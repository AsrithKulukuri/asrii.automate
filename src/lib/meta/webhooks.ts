import crypto from "crypto";
import { MetaWebhookPayload, WebhookCommentChangeValue } from "./types";
import {
  getMetaAppSecret,
  getWebhookVerifyToken,
  isLiveMetaEnabled,
} from "./config";

export type HandshakeFailureReason =
  | "missing_verify_token_config"
  | "invalid_mode"
  | "missing_token"
  | "missing_challenge"
  | "token_mismatch";

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Validates Meta's Webhook verification handshake parameters.
 * Reads server-side META_VERIFY_TOKEN unless an explicit expectedToken is provided (e.g. in tests).
 */
export function verifyWebhookHandshake(
  mode: string | null,
  token: string | null,
  challenge: string | null,
  expectedToken?: string
): { isValid: boolean; challenge?: string; reason?: HandshakeFailureReason } {
  const configuredToken =
    expectedToken !== undefined ? expectedToken.trim() : getWebhookVerifyToken();

  if (!configuredToken) {
    return { isValid: false, reason: "missing_verify_token_config" };
  }

  if (mode !== "subscribe") {
    return { isValid: false, reason: "invalid_mode" };
  }

  if (!token) {
    return { isValid: false, reason: "missing_token" };
  }

  if (!challenge) {
    return { isValid: false, reason: "missing_challenge" };
  }

  if (!constantTimeEquals(token, configuredToken)) {
    return { isValid: false, reason: "token_mismatch" };
  }

  return { isValid: true, challenge };
}

/**
 * Verifies incoming Meta webhook payload signature using HMAC-SHA256.
 * Meta header: x-hub-signature-256 = sha256=<hex_hash>
 */
export function verifyWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null,
  appSecret?: string
): boolean {
  const secret = appSecret !== undefined ? appSecret.trim() : getMetaAppSecret();

  if (!secret) {
    // In production or live Meta mode, refusing to verify without a secret is essential for security
    if (process.env.NODE_ENV === "production" || isLiveMetaEnabled()) {
      console.error("[Webhook] META_APP_SECRET is required in production/live mode for signature verification.");
      return false;
    }
    // Local sandbox dev mode without secret allows test payloads
    return true;
  }

  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }

  const expectedSignature = signatureHeader.slice(7).trim();
  if (!/^[a-fA-F0-9]{64}$/.test(expectedSignature)) {
    return false;
  }

  const hmac = crypto.createHmac("sha256", secret);
  const calculatedSignature = hmac.update(rawBody).digest("hex");

  try {
    const expectedBuf = Buffer.from(expectedSignature, "hex");
    const calculatedBuf = Buffer.from(calculatedSignature, "hex");

    if (expectedBuf.length !== calculatedBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, calculatedBuf);
  } catch {
    return false;
  }
}

export interface ExtractedCommentEvent {
  eventId: string;
  accountId: string;
  postId: string;
  commentId: string;
  username: string;
  fromId: string;
  text: string;
  timestamp: number;
  field: string;
  parentId?: string;
}

export interface WebhookPayloadSummary {
  isValidStructure: boolean;
  object: string | null;
  entryCount: number;
  entryIds: string[];
  fields: string[];
  messagingCount: number;
}

interface RawCommentValue extends Partial<WebhookCommentChangeValue> {
  comment_id?: string;
  media_id?: string;
  post_id?: string;
  message?: string;
  item?: string;
  verb?: string;
  sender_id?: string;
  sender_name?: string;
}

/**
 * Extracts structural metadata from a Meta webhook payload for safe observability logging
 * without exposing sensitive user content or tokens.
 */
export function summarizeWebhookPayload(payload: unknown): WebhookPayloadSummary {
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

  const typed = payload as Partial<MetaWebhookPayload>;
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
    if (entry && entry.id !== undefined && entry.id !== null) {
      entryIds.push(String(entry.id));
    }
    if (Array.isArray(entry?.changes)) {
      for (const change of entry.changes) {
        if (change && typeof change.field === "string") {
          fieldsSet.add(change.field);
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

/**
 * Parses normalized Instagram comment events from Meta webhook payloads.
 * Supports Instagram Login `comments` / `live_comments` (`value.id`, `value.comment_id`, `value.media.id`)
 * as well as Page-linked `feed` comment events (`value.item === "comment"`, `value.message`, `value.post_id`).
 */
export function parseInstagramCommentEvents(payload: MetaWebhookPayload): ExtractedCommentEvent[] {
  const events: ExtractedCommentEvent[] = [];

  if (!payload || !Array.isArray(payload.entry)) {
    return events;
  }

  if (payload.object && payload.object !== "instagram" && payload.object !== "page") {
    return events;
  }

  for (const entry of payload.entry) {
    if (!entry || entry.id === undefined || entry.id === null) {
      continue;
    }
    const accountId = String(entry.id);

    if (Array.isArray(entry.changes)) {
      for (const change of entry.changes) {
        if (!change || typeof change.field !== "string") {
          continue;
        }

        const isCommentField =
          change.field === "comments" ||
          change.field === "live_comments" ||
          change.field === "feed";

        if (!isCommentField || !change.value || typeof change.value !== "object") {
          continue;
        }

        const val = change.value as RawCommentValue;

        // For Page `feed` events, ignore non-comment items (likes, reactions, posts)
        // and deletions/edits that do not represent an added comment.
        if (change.field === "feed") {
          if (val.item && val.item !== "comment") {
            continue;
          }
          if (val.verb && val.verb !== "add") {
            continue;
          }
        }

        const commentId = val.id || val.comment_id;
        const rawText =
          typeof val.text === "string"
            ? val.text
            : typeof val.message === "string"
            ? val.message
            : "";

        if (!commentId || rawText.trim().length === 0) {
          continue;
        }

        const postId = val.media?.id || val.media_id || val.post_id;
        const fromId = val.from?.id || val.sender_id;
        const username = val.from?.username || val.sender_name || "instagram_user";

        events.push({
          eventId: `evt_${accountId}_${String(commentId)}`,
          accountId,
          postId: postId ? String(postId) : "post_unknown",
          commentId: String(commentId),
          username: String(username),
          fromId: fromId ? String(fromId) : "ig_user_unknown",
          text: rawText,
          timestamp: normalizeTimestamp(val.created_time || entry.time),
          field: change.field,
          parentId: val.parent_id ? String(val.parent_id) : undefined,
        });
      }
    }
  }

  return events;
}

function normalizeTimestamp(value?: number): number {
  if (!value || !Number.isFinite(value)) return Date.now();
  return value < 1e12 ? value * 1000 : value;
}
