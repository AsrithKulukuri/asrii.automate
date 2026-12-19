import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  verifyWebhookHandshake,
  verifyWebhookSignature,
  parseInstagramCommentEvents,
  summarizeWebhookPayload,
} from "@/lib/meta/webhooks";
import {
  isLiveMetaEnabled,
  isWebhookVerifyTokenConfigured,
} from "@/lib/meta/config";
import { executeWorkflow } from "@/lib/engine/executor";
import { DEMO_WORKSPACE_ID } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";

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
 * GET /api/webhooks/instagram
 * Meta Webhook Verification Handshake
 */
export async function GET(request: NextRequest) {
  const searchParams =
    request.nextUrl?.searchParams ??
    new URL(request.url, "http://localhost").searchParams;

  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const verification = verifyWebhookHandshake(mode, token, challenge);

  if (verification.isValid && verification.challenge) {
    console.info("[Webhook GET] Meta handshake verified", {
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

  console.warn("[Webhook GET] Meta handshake rejected", {
    reason: verification.reason,
    mode: mode || null,
    hasToken: Boolean(token),
    hasChallenge: Boolean(challenge),
    verifyTokenConfigured: isWebhookVerifyTokenConfigured(),
  });

  return NextResponse.json(
    { error: "Forbidden: Invalid verification token or parameters" },
    { status: 403 }
  );
}

/**
 * POST /api/webhooks/instagram
 * Ingests incoming Instagram webhook events (comments, live_comments, feed comments)
 * with HMAC verification, multi-tenant isolation, idempotency, and structured observability.
 */
export async function POST(request: NextRequest) {
  try {
    // 1. Rate limiting protection against volumetric abuse (300 requests / minute)
    const ip = request.headers.get("x-forwarded-for") || "webhook_client";
    const rateCheck = checkRateLimit(`webhook_${ip}`, { limit: 300, windowMs: 60000 });
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: "Rate limit exceeded on webhook ingestion" },
        { status: 429, headers: { "Retry-After": Math.ceil(rateCheck.reset / 1000).toString() } }
      );
    }

    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-hub-signature-256");

    console.info("[Webhook POST] Event received", {
      bodyBytes: rawBody.length,
      hasSignatureHeader: Boolean(signatureHeader),
    });

    // 2. Verify HMAC-SHA256 signature
    const isValidSignature = verifyWebhookSignature(rawBody, signatureHeader);
    if (!isValidSignature) {
      console.warn("[Webhook POST] Rejected webhook due to invalid x-hub-signature-256", {
        hasSignatureHeader: Boolean(signatureHeader),
      });
      return NextResponse.json(
        { error: "Unauthorized: Invalid x-hub-signature-256 header" },
        { status: 401 }
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      console.warn("[Webhook POST] Rejected invalid JSON payload");
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const summary = summarizeWebhookPayload(payload);
    if (!summary.isValidStructure) {
      console.warn("[Webhook POST] Rejected invalid webhook structure (missing entry array)", {
        object: summary.object,
      });
      return NextResponse.json(
        { error: "Invalid webhook payload: missing entry array" },
        { status: 400 }
      );
    }

    if (summary.object && summary.object !== "instagram" && summary.object !== "page") {
      console.warn("[Webhook POST] Rejected unsupported webhook object type", {
        object: summary.object,
      });
      return NextResponse.json(
        { error: `Unsupported webhook object type: ${summary.object}` },
        { status: 400 }
      );
    }

    // 3. Extract normalized comment events
    const commentEvents = parseInstagramCommentEvents(payload as Parameters<typeof parseInstagramCommentEvents>[0]);

    console.info("[Webhook POST] Payload parsed", {
      object: summary.object,
      entryCount: summary.entryCount,
      entryIds: summary.entryIds,
      fields: summary.fields,
      messagingCount: summary.messagingCount,
      commentEventCount: commentEvents.length,
    });

    if (commentEvents.length === 0) {
      console.info("[Webhook POST] No comment events extracted from payload", {
        fields: summary.fields,
        messagingCount: summary.messagingCount,
      });
      return NextResponse.json({
        received: true,
        status: "NO_COMMENT_EVENTS",
        total: 0,
        processed: 0,
        duplicates: 0,
        ignored: 0,
        unmapped: 0,
        failed: 0,
        fields: summary.fields,
      });
    }

    let processedCount = 0;
    let duplicateCount = 0;
    let ignoredCount = 0;
    let unmappedCount = 0;
    let failedCount = 0;
    const failures: Array<{ workflowId: string; executionId?: string; error: string }> = [];

    for (const evt of commentEvents) {
      console.info("[Webhook POST] Comment event extracted", {
        eventId: evt.eventId,
        field: evt.field,
        accountId: evt.accountId,
        postId: evt.postId,
        commentId: evt.commentId,
      });

      // 4. Multi-Tenant Account & Workspace Identification
      let workspaceId: string | null = null;
      let matchedAccountId: string | null = null;

      const account = await prisma.connectedAccount.findFirst({
        where: {
          igUserId: evt.accountId,
          isActive: true,
        },
      });

      if (account) {
        workspaceId = account.workspaceId;
        matchedAccountId = account.id;
        console.info("[Webhook POST] Account & workspace identified", {
          eventId: evt.eventId,
          accountId: evt.accountId,
          connectedAccountId: account.id,
          igUsername: account.igUsername,
          workspaceId,
        });

        // Ignore our own comments/public replies to avoid automation loops
        if (
          evt.fromId === account.igUserId ||
          evt.username.toLowerCase() === account.igUsername.toLowerCase()
        ) {
          console.info("[Webhook POST] Ignored self-comment to prevent reply loop", {
            eventId: evt.eventId,
            accountId: evt.accountId,
            commentId: evt.commentId,
          });
          const existingSelf = await prisma.webhookEvent.findUnique({
            where: { eventId: evt.eventId },
          });
          if (!existingSelf) {
            await prisma.webhookEvent
              .create({
                data: {
                  workspaceId,
                  eventId: evt.eventId,
                  objectType: "instagram",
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
      } else {
        const inactiveMatch = await prisma.connectedAccount.findFirst({
          where: { igUserId: evt.accountId },
        });

        if (process.env.NODE_ENV !== "production" && !isLiveMetaEnabled()) {
          const fallbackWorkspace = await prisma.workspace.findFirst();
          workspaceId = fallbackWorkspace?.id || DEMO_WORKSPACE_ID;
          console.info("[Webhook POST] Sandbox fallback workspace resolved", {
            eventId: evt.eventId,
            accountId: evt.accountId,
            workspaceId,
          });
        } else {
          const reason = inactiveMatch ? "account_inactive" : "unknown_ig_account";
          console.warn("[Webhook POST] Account identification failed", {
            eventId: evt.eventId,
            accountId: evt.accountId,
            reason,
          });
          if (inactiveMatch?.workspaceId) {
            const existingIgnored = await prisma.webhookEvent.findUnique({
              where: { eventId: evt.eventId },
            });
            if (!existingIgnored) {
              await prisma.webhookEvent
                .create({
                  data: {
                    workspaceId: inactiveMatch.workspaceId,
                    eventId: evt.eventId,
                    objectType: "instagram",
                    rawPayload: JSON.stringify(evt),
                    signature: signatureHeader || undefined,
                    status: "IGNORED",
                  },
                })
                .catch(() => {});
            }
          }
          unmappedCount++;
          continue;
        }
      }

      // 5. Idempotent Deduplication & Safe Retry Check
      const existing = await prisma.webhookEvent.findUnique({
        where: { eventId: evt.eventId },
      });

      if (
        existing &&
        (existing.status === "PROCESSED" ||
          existing.status === "PROCESSING" ||
          existing.status === "IGNORED")
      ) {
        console.info("[Webhook POST] Duplicate event skipped", {
          eventId: evt.eventId,
          existingStatus: existing.status,
        });
        duplicateCount++;
        continue;
      }

      if (existing && existing.status === "FAILED") {
        console.info("[Webhook POST] Retrying previously failed event", {
          eventId: evt.eventId,
        });
        await prisma.webhookEvent.update({
          where: { eventId: evt.eventId },
          data: { status: "PROCESSING" },
        });
      } else {
        try {
          await prisma.webhookEvent.create({
            data: {
              workspaceId,
              eventId: evt.eventId,
              objectType: "instagram",
              rawPayload: JSON.stringify(evt),
              signature: signatureHeader || undefined,
              status: "PROCESSING",
            },
          });
        } catch (createErr) {
          if (isUniqueConstraintError(createErr)) {
            duplicateCount++;
            continue;
          }
          throw createErr;
        }
      }

      // 6. Active Workflow Retrieval & Execution (Strictly INSTAGRAM only)
      const activeWorkflows = await prisma.workflow.findMany({
        where: {
          workspaceId,
          platform: "INSTAGRAM",
          isActive: true,
          OR: [
            { connectedAccountId: matchedAccountId },
            { connectedAccountId: null },
          ],
        },
      });

      console.info("[Webhook POST] Active workflows retrieved", {
        eventId: evt.eventId,
        workspaceId,
        workflowCount: activeWorkflows.length,
        workflowIds: activeWorkflows.map((w) => w.id),
      });

      let eventHadRetryableOrUnexpectedFailure = false;
      let eventHadAnyFailure = false;

      for (const wf of activeWorkflows) {
        try {
          const result = await executeWorkflow({
            workflowId: wf.id,
            workspaceId,
            mode: isLiveMetaEnabled() ? "LIVE" : "MOCK",
            connectedAccountId: matchedAccountId || undefined,
            event: {
              eventId: evt.eventId,
              postId: evt.postId,
              commentId: evt.commentId,
              username: evt.username,
              text: evt.text,
              createdTime: evt.timestamp,
            },
          });

          console.info("[Webhook POST] Workflow execution completed", {
            eventId: evt.eventId,
            workflowId: wf.id,
            executionId: result.executionId,
            status: result.status,
            mode: result.mode,
          });

          if (result.status === "FAILED") {
            eventHadAnyFailure = true;
            failedCount++;
            failures.push({
              workflowId: wf.id,
              executionId: result.executionId,
              error: result.errorMessage || "Workflow execution failed",
            });
            if (result.responsePayload?.retryable === true) {
              eventHadRetryableOrUnexpectedFailure = true;
            }
          }
        } catch (wfErr) {
          const msg = (wfErr as Error).message || "Unexpected workflow error";
          eventHadRetryableOrUnexpectedFailure = true;
          eventHadAnyFailure = true;
          failedCount++;
          failures.push({
            workflowId: wf.id,
            error: msg,
          });

          console.error("[Webhook POST] Workflow execution error:", {
            workflowId: wf.id,
            eventId: evt.eventId,
            message: msg,
          });

          // Ensure unexpected execution failures are visible in Activity
          if (typeof prisma.workflowExecution?.create === "function") {
            await prisma.workflowExecution
              .create({
                data: {
                  workflowId: wf.id,
                  triggerEventId: evt.eventId,
                  status: "FAILED",
                  mode: isLiveMetaEnabled() ? "LIVE" : "MOCK",
                  inputPayload: JSON.stringify({
                    postId: evt.postId,
                    commentId: evt.commentId,
                    username: evt.username,
                    text: evt.text,
                  }),
                  executionLogs: JSON.stringify([
                    {
                      step: "WEBHOOK_DISPATCH",
                      status: "FAILED",
                      durationMs: 0,
                      description: msg,
                    },
                  ]),
                  durationMs: 0,
                  errorMessage: msg,
                },
              })
              .catch(() => {});
          }
        }
      }

      await prisma.webhookEvent.update({
        where: { eventId: evt.eventId },
        data: {
          status: eventHadRetryableOrUnexpectedFailure ? "FAILED" : "PROCESSED",
        },
      });

      if (!eventHadAnyFailure) {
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
      status: overallStatus,
      total: commentEvents.length,
      processed: processedCount,
      duplicates: duplicateCount,
      ignored: ignoredCount,
      unmapped: unmappedCount,
      failed: failedCount,
      ...(failures.length > 0 ? { failures } : {}),
    });
  } catch (error) {
    console.error("Webhook ingestion error:", (error as Error).message);
    return NextResponse.json(
      { error: "Webhook ingestion failed" },
      { status: 500 }
    );
  }
}
