import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { DEMO_WORKSPACE_ID } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  isFacebookVerifyTokenConfigured,
  isLiveFacebookEnabled,
} from "@/lib/meta/facebook/config";
import {
  parseFacebookWebhookEvents,
  summarizeFacebookWebhookPayload,
  verifyFacebookWebhookHandshake,
  verifyFacebookWebhookSignature,
} from "@/lib/meta/facebook/webhooks";
import { executeFacebookWorkflow } from "@/lib/engine/facebook-executor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

/**
 * GET /api/webhooks/facebook
 * Meta Facebook Page & Messenger Webhook Verification Handshake.
 * Strictly validates against FACEBOOK_VERIFY_TOKEN (never reuses META_VERIFY_TOKEN).
 */
export async function GET(request: NextRequest) {
  const searchParams =
    request.nextUrl?.searchParams ??
    new URL(request.url, "http://localhost").searchParams;

  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const verification = verifyFacebookWebhookHandshake(mode, token, challenge);

  if (verification.isValid && verification.challenge) {
    console.info("[FB Webhook GET] Handshake verified", {
      mode,
      hasChallenge: true,
    });
    return new NextResponse(verification.challenge, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  console.warn("[FB Webhook GET] Handshake rejected", {
    reason: verification.reason,
    mode: mode || null,
    hasToken: Boolean(token),
    hasChallenge: Boolean(challenge),
    verifyTokenConfigured: isFacebookVerifyTokenConfigured(),
  });

  return NextResponse.json(
    { error: "Forbidden: Invalid Facebook verification token or parameters" },
    { status: 403 }
  );
}

/**
 * POST /api/webhooks/facebook
 * Ingests Facebook Page Messenger events (messages, postbacks, deliveries, reads, reactions, handover)
 * and Page Feed comments cleanly isolated from Instagram.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for") || "fb_webhook_client";
    const rateCheck = checkRateLimit(`fb_webhook_${ip}`, { limit: 300, windowMs: 60000 });
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: "Rate limit exceeded on Facebook webhook ingestion" },
        { status: 429, headers: { "Retry-After": Math.ceil(rateCheck.reset / 1000).toString() } }
      );
    }

    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-hub-signature-256");

    console.info("[FB Webhook POST] Event received", {
      bodyBytes: rawBody.length,
      hasSignatureHeader: Boolean(signatureHeader),
    });

    const isValidSig = verifyFacebookWebhookSignature(rawBody, signatureHeader);
    if (!isValidSig) {
      console.warn("[FB Webhook POST] Rejected invalid x-hub-signature-256");
      return NextResponse.json(
        { error: "Unauthorized: Invalid x-hub-signature-256 header" },
        { status: 401 }
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      console.warn("[FB Webhook POST] Rejected malformed JSON");
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const summary = summarizeFacebookWebhookPayload(payload);
    if (!summary.isValidStructure) {
      return NextResponse.json(
        { error: "Invalid Facebook webhook payload: missing entry array" },
        { status: 400 }
      );
    }

    if (summary.object && summary.object !== "page") {
      console.warn("[FB Webhook POST] Rejected non-page webhook object type", {
        object: summary.object,
      });
      return NextResponse.json(
        { error: `Unsupported Facebook webhook object type: ${summary.object}` },
        { status: 400 }
      );
    }

    const events = parseFacebookWebhookEvents(payload);
    console.info("[FB Webhook POST] Payload parsed", {
      object: summary.object,
      entryIds: summary.entryIds,
      fields: summary.fields,
      extractedCount: events.length,
    });

    if (events.length === 0) {
      return NextResponse.json({
        received: true,
        status: "NO_ACTIONABLE_EVENTS",
        total: 0,
        processed: 0,
        duplicates: 0,
        ignored: 0,
        unmapped: 0,
        failed: 0,
      });
    }

    let processedCount = 0;
    let duplicateCount = 0;
    let ignoredCount = 0;
    let unmappedCount = 0;
    let failedCount = 0;
    const failures: Array<{ workflowId: string; executionId?: string; error: string }> = [];

    const liveMode = isLiveFacebookEnabled();

    for (const evt of events) {
      const fbPage = await prisma.facebookPage.findFirst({
        where: { pageId: evt.pageId, isActive: true },
      });

      let workspaceId: string | null = fbPage?.workspaceId || null;

      if (!fbPage) {
        if (process.env.NODE_ENV !== "production" && !liveMode) {
          const fallbackWs = await prisma.workspace.findFirst().catch(() => null);
          workspaceId = fallbackWs?.id || DEMO_WORKSPACE_ID;
        } else {
          console.warn("[FB Webhook POST] Unknown or inactive Facebook Page", {
            eventId: evt.eventId,
            pageId: evt.pageId,
          });
          unmappedCount++;
          continue;
        }
      }

      if (!workspaceId) {
        unmappedCount++;
        continue;
      }

      // Idempotency check
      const existing = await prisma.webhookEvent.findUnique({
        where: { eventId: evt.eventId },
      });
      if (
        existing &&
        (existing.status === "PROCESSED" ||
          existing.status === "PROCESSING" ||
          existing.status === "IGNORED")
      ) {
        duplicateCount++;
        continue;
      }

      // Non-replyable / self-echo / unsupported events
      if (evt.kind === "SELF_ECHO_IGNORED" || evt.kind === "UNSUPPORTED_EVENT") {
        if (!existing) {
          await prisma.webhookEvent
            .create({
              data: {
                workspaceId,
                platform: "FACEBOOK",
                eventId: evt.eventId,
                objectType: "page",
                rawPayload: JSON.stringify(evt),
                signature: signatureHeader || undefined,
                status: "IGNORED",
              },
            })
            .catch(() => {});
        }
        ignoredCount++;
        continue;
      }

      // Self-comment loop check for Page comments
      if (
        evt.kind === "PAGE_COMMENT_RECEIVED" &&
        fbPage &&
        (evt.senderId === fbPage.pageId ||
          evt.senderName.toLowerCase() === fbPage.pageName.toLowerCase())
      ) {
        if (!existing) {
          await prisma.webhookEvent
            .create({
              data: {
                workspaceId,
                platform: "FACEBOOK",
                eventId: evt.eventId,
                objectType: "page",
                rawPayload: JSON.stringify(evt),
                signature: signatureHeader || undefined,
                status: "IGNORED",
              },
            })
            .catch(() => {});
        }
        ignoredCount++;
        continue;
      }

      // Record PROCESSING state atomically
      if (existing && existing.status === "FAILED") {
        await prisma.webhookEvent.update({
          where: { eventId: evt.eventId },
          data: { status: "PROCESSING" },
        });
      } else {
        try {
          await prisma.webhookEvent.create({
            data: {
              workspaceId,
              platform: "FACEBOOK",
              eventId: evt.eventId,
              objectType: "page",
              rawPayload: JSON.stringify(evt),
              signature: signatureHeader || undefined,
              status: "PROCESSING",
            },
          });
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            duplicateCount++;
            continue;
          }
          throw err;
        }
      }

      // Telemetry events (delivery, read, reaction, handover callbacks)
      if (
        evt.kind === "MESSAGE_DELIVERY" ||
        evt.kind === "MESSAGE_READ" ||
        evt.kind === "MESSAGE_REACTION"
      ) {
        await prisma.webhookEvent.update({
          where: { eventId: evt.eventId },
          data: { status: "PROCESSED" },
        });
        processedCount++;
        continue;
      }

      if (evt.kind === "HANDOVER_PASS_THREAD_CONTROL" || evt.kind === "HANDOVER_TAKE_THREAD_CONTROL") {
        const handedOver = evt.kind === "HANDOVER_PASS_THREAD_CONTROL";
        await prisma.messengerConversation
          .upsert({
            where: {
              workspaceId_pageId_senderPsid: {
                workspaceId,
                pageId: evt.pageId,
                senderPsid: evt.senderId,
              },
            },
            update: {
              handedOverToHuman: handedOver,
              handoverReason: handedOver ? evt.handoverMetadata || "Meta Handover Event" : null,
              handedOverAt: handedOver ? new Date() : null,
            },
            create: {
              workspaceId,
              pageId: evt.pageId,
              senderPsid: evt.senderId,
              senderName: evt.senderName,
              handedOverToHuman: handedOver,
              handoverReason: handedOver ? evt.handoverMetadata || "Meta Handover Event" : null,
              handedOverAt: handedOver ? new Date() : null,
            },
          })
          .catch(() => {});

        await prisma.webhookEvent.update({
          where: { eventId: evt.eventId },
          data: { status: "PROCESSED" },
        });
        processedCount++;
        continue;
      }

      // Track Messenger conversation state for window & Welcome/Returning checks
      let isFirstMessage = false;
      let messageCount = 1;
      let handedOverToHuman = false;
      const lastUserMessageAt = evt.timestamp;

      if (evt.kind === "MESSAGE_RECEIVED" || evt.kind === "POSTBACK_RECEIVED") {
        try {
          const prevConv = await prisma.messengerConversation.findUnique({
            where: {
              workspaceId_pageId_senderPsid: {
                workspaceId,
                pageId: evt.pageId,
                senderPsid: evt.senderId,
              },
            },
          });
          isFirstMessage = !prevConv || prevConv.messageCount === 0;
          messageCount = (prevConv?.messageCount || 0) + 1;
          handedOverToHuman = Boolean(prevConv?.handedOverToHuman);

          await prisma.messengerConversation.upsert({
            where: {
              workspaceId_pageId_senderPsid: {
                workspaceId,
                pageId: evt.pageId,
                senderPsid: evt.senderId,
              },
            },
            update: {
              lastUserMessageAt: new Date(evt.timestamp),
              messageCount: { increment: 1 },
            },
            create: {
              workspaceId,
              pageId: evt.pageId,
              senderPsid: evt.senderId,
              senderName: evt.senderName,
              lastUserMessageAt: new Date(evt.timestamp),
              messageCount: 1,
              handedOverToHuman: false,
            },
          });
        } catch {
          // Non-fatal if conversation table is unavailable in lightweight mock tests
        }
      }

      // Load strictly FACEBOOK workflows for this workspace & page
      const activeWorkflows = await prisma.workflow.findMany({
        where: {
          workspaceId,
          platform: "FACEBOOK",
          isActive: true,
          OR: [
            ...(fbPage ? [{ facebookPageId: fbPage.id }] : []),
            { facebookPageId: null },
          ],
        },
      });

      const parseTriggerType = (wf: { triggerConfig: string }) => {
        try {
          return (JSON.parse(wf.triggerConfig) as { type?: string }).type || "MESSENGER_MESSAGE";
        } catch {
          return "MESSENGER_MESSAGE";
        }
      };

      const defaultReplyWorkflows = activeWorkflows.filter(
        (wf) => parseTriggerType(wf) === "MESSENGER_DEFAULT"
      );
      const primaryWorkflows = activeWorkflows.filter(
        (wf) => parseTriggerType(wf) !== "MESSENGER_DEFAULT"
      );

      let anyPrimaryMatchedAndSucceeded = false;
      let eventHadRetryableFailure = false;
      let eventHadFailure = false;

      const runList = async (workflowsToRun: typeof activeWorkflows) => {
        for (const wf of workflowsToRun) {
          try {
            const res = await executeFacebookWorkflow({
              workflowId: wf.id,
              workspaceId,
              mode: liveMode ? "LIVE" : "MOCK",
              facebookPageRecordId: fbPage?.id,
              event: {
                eventId: evt.eventId,
                kind: evt.kind as "MESSAGE_RECEIVED" | "POSTBACK_RECEIVED" | "PAGE_COMMENT_RECEIVED",
                pageId: evt.pageId,
                senderId: evt.senderId,
                senderName: evt.senderName,
                text: evt.text,
                postId: evt.postId,
                commentId: evt.commentId,
                postbackPayload: evt.postbackPayload,
                postbackTitle: evt.postbackTitle,
                isFirstMessage,
                messageCount,
                handedOverToHuman,
                lastUserMessageAt,
                createdTime: evt.timestamp,
              },
            });

            if (res.status === "SUCCESS") {
              anyPrimaryMatchedAndSucceeded = true;
            } else if (res.status === "FAILED") {
              eventHadFailure = true;
              failedCount++;
              failures.push({
                workflowId: wf.id,
                executionId: res.executionId,
                error: res.errorMessage || "Facebook workflow failed",
              });
              if (res.responsePayload?.retryable === true) {
                eventHadRetryableFailure = true;
              }
            }
          } catch (wfErr) {
            const msg = (wfErr as Error).message || "Unexpected Facebook workflow error";
            eventHadFailure = true;
            eventHadRetryableFailure = true;
            failedCount++;
            failures.push({ workflowId: wf.id, error: msg });
          }
        }
      };

      await runList(primaryWorkflows);

      // Default Reply fallback: execute ONLY for Messenger messages when no primary workflow matched
      if (
        (evt.kind === "MESSAGE_RECEIVED" || evt.kind === "POSTBACK_RECEIVED") &&
        !anyPrimaryMatchedAndSucceeded &&
        !handedOverToHuman &&
        defaultReplyWorkflows.length > 0
      ) {
        await runList(defaultReplyWorkflows);
      }

      await prisma.webhookEvent.update({
        where: { eventId: evt.eventId },
        data: { status: eventHadRetryableFailure ? "FAILED" : "PROCESSED" },
      });

      if (!eventHadFailure) {
        processedCount++;
      }
    }

    const overallStatus =
      failedCount > 0
        ? processedCount > 0
          ? "PARTIAL_FAILURE"
          : "FAILED"
        : unmappedCount > 0 && processedCount === 0
        ? "UNMAPPED"
        : "OK";

    return NextResponse.json({
      received: true,
      platform: "FACEBOOK",
      status: overallStatus,
      total: events.length,
      processed: processedCount,
      duplicates: duplicateCount,
      ignored: ignoredCount,
      unmapped: unmappedCount,
      failed: failedCount,
      ...(failures.length > 0 ? { failures } : {}),
    });
  } catch (error) {
    console.error("[FB Webhook POST] Error:", (error as Error).message);
    return NextResponse.json(
      { error: "Facebook webhook ingestion failed" },
      { status: 500 }
    );
  }
}
