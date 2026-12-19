import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { executeWorkflow } from "@/lib/engine/executor";
import { prisma } from "@/lib/db";
import {
  isLiveMetaEnabled,
  isMockOrDemoIdentifier,
  isValidMetaResourceId,
} from "@/lib/meta/config";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    const {
      workflowId,
      mode = "MOCK",
      postId,
      commentId,
      username,
      text,
      confirmedLive = false,
      createdTime,
    } = body;

    if (!workflowId) {
      return NextResponse.json({ error: "workflowId is required" }, { status: 400 });
    }

    if (!text || typeof text !== "string" || text.trim() === "") {
      return NextResponse.json({ error: "Comment text cannot be empty" }, { status: 400 });
    }

    const normalizedMode = mode === "LIVE" ? "LIVE" : "MOCK";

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

    // Audit log
    await prisma.auditLog.create({
      data: {
        workspaceId: user.workspaceId,
        userId: user.id,
        action: "PLAYGROUND_TEST",
        targetType: "WORKFLOW",
        targetId: workflowId,
        metadata: JSON.stringify({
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
