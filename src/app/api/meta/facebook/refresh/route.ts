import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  FacebookConnectionError,
  refreshAndVerifyFacebookPage,
} from "@/lib/meta/facebook/account-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/meta/facebook/refresh
 * Verifies Facebook Page token validity, granted scopes, and webhook subscription status.
 */
export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json().catch(() => ({}));

    const result = await refreshAndVerifyFacebookPage({
      workspaceId: user.workspaceId,
      userId: user.id,
      facebookPageRecordId:
        typeof body.facebookPageId === "string" ? body.facebookPageId : undefined,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (error instanceof FacebookConnectionError) {
      return NextResponse.json(
        { error: error.message, ...(error.details || {}) },
        { status: error.statusCode }
      );
    }
    return NextResponse.json(
      { error: (error as Error).message || "Failed to refresh Facebook Page verification" },
      { status: 500 }
    );
  }
}
