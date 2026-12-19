import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  AccountConnectionError,
  refreshAndVerifyConnectedAccount,
} from "@/lib/meta/account-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/meta/refresh
 * Re-verifies permissions, refreshes Instagram long-lived token where supported,
 * and ensures webhook subscription is active.
 */
export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json().catch(() => ({}));

    const result = await refreshAndVerifyConnectedAccount({
      workspaceId: user.workspaceId,
      userId: user.id,
      accountId: typeof body.accountId === "string" ? body.accountId : undefined,
      attemptTokenRefresh: body.refreshToken !== false,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (error instanceof AccountConnectionError) {
      return NextResponse.json(
        { error: error.message, ...(error.details || {}) },
        { status: error.statusCode }
      );
    }
    return NextResponse.json(
      { error: (error as Error).message || "Failed to refresh or verify account" },
      { status: 500 }
    );
  }
}
