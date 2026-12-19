import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { executeWorkflow } from "@/lib/engine/executor";
import { executeFacebookWorkflow } from "@/lib/engine/facebook-executor";
import { prisma } from "@/lib/db";
import {
  isLiveMetaEnabled,
  isMockOrDemoIdentifier,
  isValidMetaResourceId,
} from "@/lib/meta/config";
import {
  isLiveFacebookEnabled,
  isValidFacebookPageId,
  isValidFacebookResourceId,
} from "@/lib/meta/facebook/config";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    const {
      workflowId,
      platform: requestedPlatform,
      mode = "MOCK",
      postId,
      commentId,
      username,
      text,
      confirmedLive = false,
      createdTime,
      // Facebook Messenger / Comment test parameters
      eventKind = "MESSAGE_RECEIVED",
      pageId,
      senderId,
      senderName,
      postbackPayload,
      isFirstMessage,
      messageCount,
    } = body;

    if (!workflowId) {
      return NextResponse.json({ error: "workflowId is required" }, { status: 400 });
    }

    const isPostback = eventKind === "POSTBACK_RECEIVED";
    if ((!text || typeof text !== "string" || text.trim() === "") && !isPostback) {
      return NextResponse.json({ error: "Message or comment text cannot be empty" }, { status: 400 });
    }

    const normalizedMode = mode === "LIVE" ? "LIVE" : "MOCK";

    // Look up workflow platform safely (supports mocked DBs returning undefined)
    let dbWorkflow: {
      platform?: string;
      facebookPageId?: string | null;
      facebookPage?: { pageId: string } | null;
    } | null = null;
    try {
      dbWorkflow =
        (await Promise.resolve(
          prisma.workflow?.findUnique?.({
            where: { id: workflowId },
            include: { facebookPage: true },
          })
        )) || null;
    } catch {
      dbWorkflow = null;
    }

    const resolvedPlatform =
      dbWorkflow?.platform === "FACEBOOK" || requestedPlatform === "FACEBOOK"
        ? "FACEBOOK"
        : "INSTAGRAM";

    if (resolvedPlatform === "FACEBOOK") {
      if (normalizedMode === "LIVE") {
        if (!confirmedLive) {
          return NextResponse.json(
            { error: "Live Facebook execution requires explicit confirmation. Set confirmedLive=true." },
            { status: 400 }
          );
        }
        if (!isLiveFacebookEnabled()) {
          return NextResponse.json(
            {
              error:
                "Live Facebook dispatch is disabled on the server (ENABLE_LIVE_FACEBOOK is not 'true'). Switch to MOCK mode or configure ENABLE_LIVE_FACEBOOK=true.",
            },
            { status: 400 }
          );
        }

        const cleanPageId =
          typeof pageId === "string" && pageId.trim()
            ? pageId.trim()
            : dbWorkflow?.facebookPage?.pageId || "";

        if (!cleanPageId || isMockOrDemoIdentifier(cleanPageId) || !isValidFacebookPageId(cleanPageId)) {
          return NextResponse.json(
            { error: "LIVE Facebook mode requires a genuine numeric Facebook Page ID (e.g. 871646052938222)." },
            { status: 400 }
          );
        }

        if (eventKind === "PAGE_COMMENT_RECEIVED") {
          const cleanCommentId = typeof commentId === "string" ? commentId.trim() : "";
          const cleanPostId = typeof postId === "string" ? postId.trim() : "";
          if (!cleanCommentId || isMockOrDemoIdentifier(cleanCommentId) || !isValidFacebookResourceId(cleanCommentId)) {
            return NextResponse.json(
              { error: "LIVE Facebook comment mode requires a genuine Facebook Comment ID." },
              { status: 400 }
            );
          }
          if (!cleanPostId || isMockOrDemoIdentifier(cleanPostId) || !isValidFacebookResourceId(cleanPostId)) {
            return NextResponse.json(
              { error: "LIVE Facebook comment mode requires a genuine Facebook Post ID." },
              { status: 400 }
            );
          }
        } else {
          const cleanSender = typeof senderId === "string" ? senderId.trim() : "";
          if (!cleanSender || isMockOrDemoIdentifier(cleanSender) || !isValidFacebookResourceId(cleanSender)) {
            return NextResponse.json(
              { error: "LIVE Messenger mode requires a genuine Messenger user PSID." },
              { status: 400 }
            );
          }
        }
      }

      const resolvedPageId =
        typeof pageId === "string" && pageId.trim()
          ? pageId.trim()
          : dbWorkflow?.facebookPage?.pageId || "871646052938222";

      const resolvedSenderId =
        typeof senderId === "string" && senderId.trim()
          ? senderId.trim()
          : normalizedMode === "LIVE"
          ? ""
          : `psid_demo_${Date.now().toString().slice(-4)}`;

      const fbResult = await executeFacebookWorkflow({
        workflowId,
        workspaceId: user.workspaceId,
        mode: normalizedMode,
        facebookPageRecordId: dbWorkflow?.facebookPageId || undefined,
        event: {
          kind:
            eventKind === "PAGE_COMMENT_RECEIVED" || eventKind === "POSTBACK_RECEIVED"
              ? eventKind
              : "MESSAGE_RECEIVED",
          pageId: resolvedPageId,
          senderId: resolvedSenderId,
          senderName:
            typeof senderName === "string" && senderName.trim()
              ? senderName.trim()
              : typeof username === "string" && username.trim()
              ? username.trim()
              : "Facebook User",
          text: (typeof text === "string" ? text : "").trim() || String(postbackPayload || "GET_STARTED"),
          postId: typeof postId === "string" && postId.trim() ? postId.trim() : "fb_post_demo_001",
          commentId:
            typeof commentId === "string" && commentId.trim()
              ? commentId.trim()
              : `fb_comment_demo_${Date.now()}`,
          postbackPayload: typeof postbackPayload === "string" ? postbackPayload : undefined,
          isFirstMessage: typeof isFirstMessage === "boolean" ? isFirstMessage : undefined,
          messageCount: typeof messageCount === "number" ? messageCount : undefined,
          createdTime:
            typeof createdTime === "number" && Number.isFinite(createdTime)
              ? createdTime
              : Date.now(),
        },
      });

      await prisma.auditLog
        .create({
          data: {
            workspaceId: user.workspaceId,
            userId: user.id,
            action: "PLAYGROUND_TEST",
            targetType: "WORKFLOW",
            targetId: workflowId,
            metadata: JSON.stringify({
              platform: "FACEBOOK",
              mode: normalizedMode,
              status: fbResult.status,
              eventKind,
            }),
          },
        })
        .catch(() => {});

      return NextResponse.json(fbResult);
    }

    // INSTAGRAM execution path (existing guardrails preserved verbatim)
    if (normalizedMode === "LIVE") {
      if (!confirmedLive) {
        return NextResponse.json(
          { error: "Live execution requires explicit confirmation. Set confirmedLive=true." },
          { status: 400 }
        );
      }

      if (!isLiveMetaEnabled()) {
        return NextResponse.json(
          {
            error:
              "Live Meta dispatch is disabled on the server (ENABLE_LIVE_META is not 'true'). Switch to MOCK mode or configure ENABLE_LIVE_META=true in Vercel.",
          },
          { status: 400 }
        );
      }

      const cleanCommentId = typeof commentId === "string" ? commentId.trim() : "";
      const cleanPostId = typeof postId === "string" ? postId.trim() : "";

      if (!cleanCommentId || isMockOrDemoIdentifier(cleanCommentId) || !isValidMetaResourceId(cleanCommentId)) {
        return NextResponse.json(
          {
            error:
              "LIVE mode requires a genuine numeric Meta Comment ID (e.g. 17987654321098765). Mock or demo IDs such as comment_demo_1001 are not permitted.",
          },
          { status: 400 }
        );
      }

      if (!cleanPostId || isMockOrDemoIdentifier(cleanPostId) || !isValidMetaResourceId(cleanPostId)) {
        return NextResponse.json(
          {
            error:
              "LIVE mode requires a genuine numeric Meta Post/Media ID (e.g. 17912345678901234). Mock or demo IDs such as post_demo_001 are not permitted.",
          },
          { status: 400 }
        );
      }
    }

    const resolvedPostId =
      normalizedMode === "LIVE"
        ? String(postId).trim()
        : typeof postId === "string" && postId.trim()
        ? postId.trim()
        : "post_demo_001";

    const resolvedCommentId =
      normalizedMode === "LIVE"
        ? String(commentId).trim()
        : typeof commentId === "string" && commentId.trim()
        ? commentId.trim()
        : `comment_demo_${Date.now()}`;

    const resolvedUsername =
      typeof username === "string" && username.trim()
        ? username.trim().replace(/^@/, "")
        : normalizedMode === "LIVE"
        ? "instagram_user"
        : "test_customer";

    const result = await executeWorkflow({
      workflowId,
      workspaceId: user.workspaceId,
      mode: normalizedMode,
      event: {
        postId: resolvedPostId,
        commentId: resolvedCommentId,
        username: resolvedUsername,
        text: text.trim(),
        createdTime:
          typeof createdTime === "number" && Number.isFinite(createdTime)
            ? createdTime
            : Date.now(),
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: user.workspaceId,
        userId: user.id,
        action: "PLAYGROUND_TEST",
        targetType: "WORKFLOW",
        targetId: workflowId,
        metadata: JSON.stringify({
          platform: "INSTAGRAM",
          mode: normalizedMode,
          status: result.status,
          username: resolvedUsername,
        }),
      },
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Workflow test execution error:", (error as Error).message);
    return NextResponse.json(
      { error: (error as Error).message || "Execution failed" },
      { status: 500 }
    );
  }
}
