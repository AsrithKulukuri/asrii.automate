import { verifyWebhookHandshake, verifyWebhookSignature } from "../webhooks";
import { getFacebookAppSecret, getFacebookVerifyToken } from "./config";
import type {
  ExtractedFacebookEvent,
  FacebookFeedChangeValue,
  FacebookMessagingWebhookItem,
} from "./types";

export interface FacebookWebhookPayloadSummary {
  isValidStructure: boolean;
  object: string | null;
  entryCount: number;
  entryIds: string[];
  fields: string[];
  messagingCount: number;
}

export function verifyFacebookWebhookHandshake(
  mode: string | null,
  token: string | null,
  challenge: string | null,
  expectedToken?: string
) {
  const resolvedExpected =
    expectedToken !== undefined ? expectedToken : getFacebookVerifyToken() ?? "";
  return verifyWebhookHandshake(mode, token, challenge, resolvedExpected);
}

export function verifyFacebookWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null,
  appSecret?: string
): boolean {
  const resolvedSecret =
    appSecret !== undefined ? appSecret : getFacebookAppSecret() ?? "";
  return verifyWebhookSignature(rawBody, signatureHeader, resolvedSecret);
}

export function summarizeFacebookWebhookPayload(payload: unknown): FacebookWebhookPayloadSummary {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      isValidStructure: false,
      object: null,
      entryCount: 0,
      entryIds: [],
      fields: [],
      messagingCount: 0,
    };
  }

  const typed = payload as {
    object?: unknown;
    entry?: Array<{
      id?: unknown;
      changes?: Array<{ field?: unknown }>;
      messaging?: unknown[];
    }>;
  };

  if (!Array.isArray(typed.entry)) {
    return {
      isValidStructure: false,
      object: typeof typed.object === "string" ? typed.object : null,
      entryCount: 0,
      entryIds: [],
      fields: [],
      messagingCount: 0,
    };
  }

  const entryIds: string[] = [];
  const fieldsSet = new Set<string>();
  let messagingCount = 0;

  for (const entry of typed.entry) {
    if (entry?.id !== undefined && entry?.id !== null) {
      entryIds.push(String(entry.id));
    }
    if (Array.isArray(entry?.changes)) {
      for (const ch of entry.changes) {
        if (ch && typeof ch.field === "string") {
          fieldsSet.add(ch.field);
        }
      }
    }
    if (Array.isArray(entry?.messaging)) {
      messagingCount += entry.messaging.length;
      if (entry.messaging.length > 0) {
        fieldsSet.add("messages");
      }
    }
  }

  return {
    isValidStructure: true,
    object: typeof typed.object === "string" ? typed.object : null,
    entryCount: typed.entry.length,
    entryIds,
    fields: Array.from(fieldsSet),
    messagingCount,
  };
}

function normalizeTs(value?: number): number {
  if (!value || !Number.isFinite(value)) return Date.now();
  return value < 1e12 ? value * 1000 : value;
}

/**
 * Extracts all Facebook Page webhook events (Messenger messages, postbacks, deliveries,
 * read receipts, reactions, handover thread controls, and Page Feed comments) cleanly and safely.
 * Rejects/skips non-"page" objects so Instagram and Facebook payloads stay strictly isolated.
 */
export function parseFacebookWebhookEvents(payload: unknown): ExtractedFacebookEvent[] {
  const events: ExtractedFacebookEvent[] = [];
  if (!payload || typeof payload !== "object") return events;

  const typed = payload as {
    object?: string;
    entry?: Array<{
      id?: string | number;
      time?: number;
      messaging?: FacebookMessagingWebhookItem[];
      changes?: Array<{ field?: string; value?: FacebookFeedChangeValue }>;
    }>;
  };

  // Facebook Page webhooks always use object: "page"
  if (typed.object && typed.object !== "page") {
    return events;
  }
  if (!Array.isArray(typed.entry)) {
    return events;
  }

  for (const entry of typed.entry) {
    if (!entry || entry.id === undefined || entry.id === null) continue;
    const pageId = String(entry.id);
    const entryTs = normalizeTs(entry.time);

    // 1. Messenger Events (entry.messaging[])
    if (Array.isArray(entry.messaging)) {
      for (let i = 0; i < entry.messaging.length; i++) {
        const m = entry.messaging[i];
        if (!m || typeof m !== "object") continue;

        const senderId = m.sender?.id ? String(m.sender.id) : "";
        const ts = normalizeTs(m.timestamp || entryTs);

        // Message event
        if (m.message) {
          if (m.message.is_echo || (senderId && senderId === pageId)) {
            const echoMid = m.message.mid || `${ts}_${i}`;
            events.push({
              eventId: `fb_echo_${pageId}_${echoMid}`,
              kind: "SELF_ECHO_IGNORED",
              pageId,
              senderId: senderId || pageId,
              senderName: "Page Echo",
              text: m.message.text || "",
              timestamp: ts,
              messageId: m.message.mid,
            });
            continue;
          }

          const rawText = typeof m.message.text === "string" ? m.message.text : "";
          const mid = m.message.mid || `msg_${senderId || "user"}_${ts}_${i}`;
          const quickReplyPayload = m.message.quick_reply?.payload;

          if (!rawText.trim() && !quickReplyPayload && (!m.message.attachments || m.message.attachments.length === 0)) {
            events.push({
              eventId: `fb_unsup_${pageId}_${mid}`,
              kind: "UNSUPPORTED_EVENT",
              pageId,
              senderId: senderId || "fb_user_unknown",
              senderName: "Messenger User",
              text: "",
              timestamp: ts,
              rawSubEvent: "empty_message",
            });
            continue;
          }

          events.push({
            eventId: `fb_msg_${pageId}_${mid}`,
            kind: "MESSAGE_RECEIVED",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: `User ${senderId ? senderId.slice(-4) : "Messenger"}`,
            text: rawText || quickReplyPayload || "[Attachment]",
            timestamp: ts,
            messageId: m.message.mid,
            quickReplyPayload,
          });
          continue;
        }

        // Postback event (Get Started / Persistent Menu / Button)
        if (m.postback) {
          const pbId = m.postback.mid || `${senderId}_${ts}_${i}`;
          events.push({
            eventId: `fb_pb_${pageId}_${pbId}`,
            kind: "POSTBACK_RECEIVED",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: `User ${senderId ? senderId.slice(-4) : "Messenger"}`,
            text: m.postback.title || m.postback.payload || "",
            timestamp: ts,
            messageId: m.postback.mid,
            postbackPayload: m.postback.payload || "",
            postbackTitle: m.postback.title || "",
          });
          continue;
        }

        // Delivery receipt
        if (m.delivery) {
          const wm = m.delivery.watermark || ts;
          const firstMid = m.delivery.mids?.[0] || String(wm);
          events.push({
            eventId: `fb_deliv_${pageId}_${senderId || "user"}_${firstMid}`,
            kind: "MESSAGE_DELIVERY",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: "Delivery Receipt",
            text: "",
            timestamp: ts,
            deliveryMids: m.delivery.mids,
            watermark: m.delivery.watermark,
          });
          continue;
        }

        // Read receipt
        if (m.read) {
          const wm = m.read.watermark || ts;
          events.push({
            eventId: `fb_read_${pageId}_${senderId || "user"}_${wm}`,
            kind: "MESSAGE_READ",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: "Read Receipt",
            text: "",
            timestamp: ts,
            watermark: m.read.watermark,
          });
          continue;
        }

        // Message reaction
        if (m.reaction) {
          const rxId = `${m.reaction.mid || ts}_${m.reaction.action || "react"}_${i}`;
          events.push({
            eventId: `fb_react_${pageId}_${rxId}`,
            kind: "MESSAGE_REACTION",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: `User ${senderId ? senderId.slice(-4) : "Messenger"}`,
            text: m.reaction.emoji || m.reaction.reaction || "",
            timestamp: ts,
            messageId: m.reaction.mid,
            reactionEmoji: m.reaction.emoji || m.reaction.reaction,
            reactionAction: m.reaction.action,
          });
          continue;
        }

        // Handover protocol events
        if (m.pass_thread_control) {
          events.push({
            eventId: `fb_pass_${pageId}_${senderId}_${ts}_${i}`,
            kind: "HANDOVER_PASS_THREAD_CONTROL",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: "Handover Protocol",
            text: m.pass_thread_control.metadata || "",
            timestamp: ts,
            handoverAppId: m.pass_thread_control.new_owner_app_id
              ? String(m.pass_thread_control.new_owner_app_id)
              : undefined,
            handoverMetadata: m.pass_thread_control.metadata,
          });
          continue;
        }

        if (m.take_thread_control) {
          events.push({
            eventId: `fb_take_${pageId}_${senderId}_${ts}_${i}`,
            kind: "HANDOVER_TAKE_THREAD_CONTROL",
            pageId,
            senderId: senderId || "fb_user_unknown",
            senderName: "Handover Protocol",
            text: m.take_thread_control.metadata || "",
            timestamp: ts,
            handoverAppId: m.take_thread_control.previous_owner_app_id
              ? String(m.take_thread_control.previous_owner_app_id)
              : undefined,
            handoverMetadata: m.take_thread_control.metadata,
          });
          continue;
        }

        // Any other unrecognized messaging sub-object
        const keys = Object.keys(m).filter((k) => k !== "sender" && k !== "recipient" && k !== "timestamp");
        events.push({
          eventId: `fb_unsup_${pageId}_${senderId || "user"}_${ts}_${i}`,
          kind: "UNSUPPORTED_EVENT",
          pageId,
          senderId: senderId || "fb_user_unknown",
          senderName: "Messenger Event",
          text: "",
          timestamp: ts,
          rawSubEvent: keys.join(",") || "unknown",
        });
      }
    }

    // 2. Facebook Page Feed Comment Events (entry.changes[])
    if (Array.isArray(entry.changes)) {
      for (let i = 0; i < entry.changes.length; i++) {
        const change = entry.changes[i];
        if (!change || change.field !== "feed" || !change.value || typeof change.value !== "object") {
          if (change?.field) {
            events.push({
              eventId: `fb_unsup_chg_${pageId}_${change.field}_${entryTs}_${i}`,
              kind: "UNSUPPORTED_EVENT",
              pageId,
              senderId: pageId,
              senderName: "Facebook Feed",
              text: "",
              timestamp: entryTs,
              rawSubEvent: `field:${change.field}`,
            });
          }
          continue;
        }

        const val = change.value;
        if (val.item && val.item !== "comment") {
          events.push({
            eventId: `fb_feed_ignored_${pageId}_${val.item}_${entryTs}_${i}`,
            kind: "UNSUPPORTED_EVENT",
            pageId,
            senderId: val.from?.id || val.sender_id || "fb_user_unknown",
            senderName: val.from?.name || val.sender_name || "Facebook User",
            text: "",
            timestamp: normalizeTs(val.created_time || entry.time),
            rawSubEvent: `feed:${val.item}:${val.verb || "unknown"}`,
          });
          continue;
        }

        if (val.verb && val.verb !== "add") {
          // Ignore comment edits or removals safely without erroring
          events.push({
            eventId: `fb_cmt_ignored_${pageId}_${val.comment_id || val.id || i}_${val.verb}`,
            kind: "UNSUPPORTED_EVENT",
            pageId,
            senderId: val.from?.id || val.sender_id || "fb_user_unknown",
            senderName: val.from?.name || val.sender_name || "Facebook User",
            text: "",
            timestamp: normalizeTs(val.created_time || entry.time),
            commentId: val.comment_id || val.id,
            rawSubEvent: `comment:${val.verb}`,
          });
          continue;
        }

        const commentId = val.comment_id || val.id;
        const rawText = typeof val.message === "string" ? val.message : typeof val.text === "string" ? val.text : "";
        if (!commentId || rawText.trim().length === 0) {
          continue;
        }

        const fromId = val.from?.id || val.sender_id || "fb_user_unknown";
        const fromName = val.from?.name || val.sender_name || "Facebook User";
        const resolvedPostId = val.post_id || val.video_id || val.photo_id;

        events.push({
          eventId: `fb_cmt_${pageId}_${String(commentId)}`,
          kind: "PAGE_COMMENT_RECEIVED",
          pageId,
          senderId: String(fromId),
          senderName: String(fromName),
          text: rawText,
          timestamp: normalizeTs(val.created_time || entry.time),
          commentId: String(commentId),
          postId: resolvedPostId ? String(resolvedPostId) : "fb_post_unknown",
          parentId: val.parent_id ? String(val.parent_id) : undefined,
        });
      }
    }
  }

  return events;
}
