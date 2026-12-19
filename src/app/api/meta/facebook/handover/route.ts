import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  passMessengerThreadControl,
  takeMessengerThreadControl,
} from "@/lib/meta/facebook/api";
import {
  FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
  isLiveFacebookEnabled,
} from "@/lib/meta/facebook/config";
import { decryptFacebookPageToken } from "@/lib/meta/facebook/token-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/facebook/handover
 * Lists Messenger conversations tracked for the current workspace (showing 24h window & handover status).
 */
export async function GET(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const { searchParams } = new URL(request.url);
    const pageId = searchParams.get("pageId")?.trim();

    const conversations = await prisma.messengerConversation.findMany({
      where: {
        workspaceId: user.workspaceId,
        ...(pageId ? { pageId } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: 30,
    });

    return NextResponse.json({ conversations });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Failed to load Messenger conversations" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/meta/facebook/handover
 * Transfers Messenger thread control to a human agent (PASS) or resumes automated bot handling (RESUME).
 */
export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    const conversationId =
      typeof body.conversationId === "string" ? body.conversationId.trim() : undefined;
    const action = body.action === "PASS" ? "PASS" : "RESUME";
    const targetAppId =
      typeof body.targetAppId === "string" && body.targetAppId.trim()
        ? body.targetAppId.trim()
        : FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID;

    let conversation = conversationId
      ? await prisma.messengerConversation.findFirst({
          where: { id: conversationId, workspaceId: user.workspaceId },
        })
      : null;

    if (!conversation && body.pageId && body.senderPsid) {
      conversation = await prisma.messengerConversation.findUnique({
        where: {
          workspaceId_pageId_senderPsid: {
            workspaceId: user.workspaceId,
            pageId: String(body.pageId).trim(),
            senderPsid: String(body.senderPsid).trim(),
          },
        },
      });
    }

    if (!conversation) {
      return NextResponse.json({ error: "Messenger conversation not found" }, { status: 404 });
    }

    const page = await prisma.facebookPage.findFirst({
      where: {
        workspaceId: user.workspaceId,
        pageId: conversation.pageId,
        isActive: true,
      },
    });

    let liveGraphSynced = false;
    let graphNote: string | undefined;

    if (page && isLiveFacebookEnabled()) {
      try {
        const token = decryptFacebookPageToken(page);
        if (action === "PASS") {
          await passMessengerThreadControl(
            page.pageId,
            conversation.senderPsid,
            targetAppId,
            token,
            "Manual human handover from Asrii Automate"
          );
        } else {
          await takeMessengerThreadControl(
            page.pageId,
            conversation.senderPsid,
            token,
            "Resumed automated responses from Asrii Automate"
          );
        }
        liveGraphSynced = true;
      } catch (err) {
        graphNote =
          err && typeof err === "object" && "description" in err
            ? String((err as { description?: string }).description)
            : (err as Error).message;
      }
    }

    const updated = await prisma.messengerConversation.update({
      where: { id: conversation.id },
      data: {
        handedOverToHuman: action === "PASS",
        handoverReason: action === "PASS" ? body.reason || "Human agent handover" : null,
        handedOverAt: action === "PASS" ? new Date() : null,
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: user.workspaceId,
        userId: user.id,
        action: action === "PASS" ? "MESSENGER_HANDOVER_PASSED" : "MESSENGER_HANDOVER_RESUMED",
        targetType: "MESSENGER_CONVERSATION",
        targetId: updated.id,
        metadata: JSON.stringify({
          pageId: updated.pageId,
          senderPsid: updated.senderPsid,
          liveGraphSynced,
        }),
      },
    });

    return NextResponse.json({
      success: true,
      conversation: updated,
      liveGraphSynced,
      graphNote,
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Failed to update handover status" },
      { status: 500 }
    );
  }
}
