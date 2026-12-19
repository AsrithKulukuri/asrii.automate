import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { disconnectFacebookPage } from "@/lib/meta/facebook/account-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/meta/facebook/disconnect
 * Unsubscribes webhooks (best-effort) and permanently removes stored encrypted Page token(s).
 */
export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json().catch(() => ({}));

    const disconnectedCount = await disconnectFacebookPage({
      workspaceId: user.workspaceId,
      userId: user.id,
      facebookPageRecordId:
        typeof body.facebookPageId === "string" ? body.facebookPageId : undefined,
    });

    return NextResponse.json({ success: true, disconnectedCount });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Failed to disconnect Facebook Page" },
      { status: 500 }
    );
  }
}
