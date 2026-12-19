import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { disconnectWorkspaceAccounts } from "@/lib/meta/account-service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const { accountId } = await request.json().catch(() => ({ accountId: undefined }));

    const disconnectedCount = await disconnectWorkspaceAccounts({
      workspaceId: user.workspaceId,
      userId: user.id,
      accountId: typeof accountId === "string" ? accountId : undefined,
    });

    return NextResponse.json({ success: true, disconnectedCount });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
