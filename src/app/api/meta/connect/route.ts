import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  AccountConnectionError,
  connectInstagramAccountWithToken,
} from "@/lib/meta/account-service";
import { exchangeOAuthCodeForLongLivedToken } from "@/lib/meta/api";
import {
  getAppBaseUrl,
  getMetaAppId,
  getMetaAppSecret,
  getMetaLoginProvider,
  getMetaRedirectUri,
} from "@/lib/meta/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/connect
 * Option A: Official Meta / Instagram OAuth Callback
 */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl?.origin || getAppBaseUrl();
  const redirectTarget = new URL("/dashboard/connect", origin);

  try {
    const searchParams =
      request.nextUrl?.searchParams ??
      new URL(request.url, origin).searchParams;

    const oauthError = searchParams.get("error_description") || searchParams.get("error");
    if (oauthError) {
      redirectTarget.searchParams.set("error", oauthError);
      return NextResponse.redirect(redirectTarget);
    }

    const code = searchParams.get("code");
    const state = searchParams.get("state");

    const cookieStore = await cookies();
    const expectedState = cookieStore.get("asrii_meta_oauth_state")?.value;

    if (!state || !expectedState || state !== expectedState) {
      redirectTarget.searchParams.set("error", "Invalid or expired OAuth state parameter. Please try again.");
      return NextResponse.redirect(redirectTarget);
    }

    if (!code) {
      redirectTarget.searchParams.set("error", "Authorization code was not returned by Meta.");
      return NextResponse.redirect(redirectTarget);
    }

    const appId = getMetaAppId();
    const appSecret = getMetaAppSecret();
    if (!appId || !appSecret) {
      redirectTarget.searchParams.set("error", "Meta App credentials (META_APP_ID / META_APP_SECRET) are not configured.");
      return NextResponse.redirect(redirectTarget);
    }

    const provider = getMetaLoginProvider();
    const redirectUri = getMetaRedirectUri(origin);
    const exchanged = await exchangeOAuthCodeForLongLivedToken({
      provider,
      code,
      appId,
      appSecret,
      redirectUri,
    });

    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    await connectInstagramAccountWithToken({
      workspaceId: user.workspaceId,
      userId: user.id,
      accessToken: exchanged.accessToken,
      expiresAt: exchanged.expiresAt,
      isDeveloperToken: false,
    });

    const response = NextResponse.redirect(
      new URL("/dashboard/connect?connected=oauth", origin)
    );
    response.cookies.delete("asrii_meta_oauth_state");
    return response;
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "OAuth connection failed";
    redirectTarget.searchParams.set("error", msg);
    const response = NextResponse.redirect(redirectTarget);
    response.cookies.delete("asrii_meta_oauth_state");
    return response;
  }
}

/**
 * POST /api/meta/connect
 * Option B: Developer Token Connect
 */
export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    const { accessToken, igUserId, igUsername } = body;

    if (!accessToken || typeof accessToken !== "string" || accessToken.trim() === "") {
      return NextResponse.json({ error: "Access token is required" }, { status: 400 });
    }

    const result = await connectInstagramAccountWithToken({
      workspaceId: user.workspaceId,
      userId: user.id,
      accessToken,
      igUserId: typeof igUserId === "string" ? igUserId : undefined,
      igUsername: typeof igUsername === "string" ? igUsername : undefined,
      isDeveloperToken: true,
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

    console.error("Connect Instagram failed:", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json(
      { error: "Failed to connect Instagram account" },
      { status: 500 }
    );
  }
}
