import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { encryptToken } from "@/lib/crypto";
import { getAppBaseUrl } from "@/lib/meta/config";
import {
  getFacebookAppId,
  getFacebookAppSecret,
  getFacebookRedirectUri,
} from "@/lib/meta/facebook/config";
import { discoverFacebookPagesFromUserToken } from "@/lib/meta/facebook/api";
import { connectFacebookPageWithToken } from "@/lib/meta/facebook/account-service";
import { exchangeFacebookOAuthCode } from "@/lib/meta/facebook/oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/facebook/callback
 * Official Facebook OAuth callback: exchanges code -> User token -> Page token(s).
 * Connects automatically when 1 Page is found; prompts Page Selection securely when >1 Page exists.
 */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl?.origin || getAppBaseUrl();
  const redirectTarget = new URL("/dashboard/connect", origin);
  redirectTarget.searchParams.set("platform", "facebook");

  try {
    const searchParams =
      request.nextUrl?.searchParams ?? new URL(request.url, origin).searchParams;

    const oauthError = searchParams.get("error_description") || searchParams.get("error");
    if (oauthError) {
      redirectTarget.searchParams.set("error", oauthError);
      return NextResponse.redirect(redirectTarget);
    }

    const code = searchParams.get("code");
    const state = searchParams.get("state");

    const cookieStore = await cookies();
    const expectedState = cookieStore.get("asrii_fb_oauth_state")?.value;

    if (!state || !expectedState || state !== expectedState) {
      redirectTarget.searchParams.set(
        "error",
        "Invalid or expired Facebook OAuth state parameter. Please try again."
      );
      return NextResponse.redirect(redirectTarget);
    }

    if (!code) {
      redirectTarget.searchParams.set("error", "Authorization code was not returned by Facebook.");
      return NextResponse.redirect(redirectTarget);
    }

    const appId = getFacebookAppId();
    const appSecret = getFacebookAppSecret();
    if (!appId || !appSecret) {
      redirectTarget.searchParams.set(
        "error",
        "Facebook App credentials (FACEBOOK_APP_ID / FACEBOOK_APP_SECRET) are not configured."
      );
      return NextResponse.redirect(redirectTarget);
    }

    const redirectUri = getFacebookRedirectUri(origin);
    console.info("[FB OAuth Callback] Exchanging authorization code", {
      redirectUri,
      hasExplicitFacebookAppId: Boolean(process.env.FACEBOOK_APP_ID?.trim()),
    });

    const exchanged = await exchangeFacebookOAuthCode({
      code,
      appId,
      appSecret,
      redirectUri,
    });

    const discovery = await discoverFacebookPagesFromUserToken(exchanged.accessToken);
    console.info("[FB OAuth Callback] Pages discovered", {
      tokenType: discovery.tokenType,
      pageCount: discovery.pages.length,
    });
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());

    if (discovery.pages.length === 1) {
      const onlyPage = discovery.pages[0];
      await connectFacebookPageWithToken({
        workspaceId: user.workspaceId,
        userId: user.id,
        accessToken: onlyPage.accessToken || exchanged.accessToken,
        preDiscoveredPage: onlyPage,
        isDeveloperToken: false,
      });

      const okUrl = new URL("/dashboard/connect", origin);
      okUrl.searchParams.set("platform", "facebook");
      okUrl.searchParams.set("connected", "oauth");
      const response = NextResponse.redirect(okUrl);
      response.cookies.delete("asrii_fb_oauth_state");
      response.cookies.delete("asrii_fb_pending_pages");
      return response;
    }

    // Multiple Facebook Pages administered: store encrypted Page options in short-lived HttpOnly cookie
    const encryptedPending = encryptToken(
      JSON.stringify({
        pages: discovery.pages,
        createdAt: Date.now(),
      })
    );

    const selectUrl = new URL("/dashboard/connect", origin);
    selectUrl.searchParams.set("platform", "facebook");
    selectUrl.searchParams.set("selectPage", "1");
    const response = NextResponse.redirect(selectUrl);
    response.cookies.delete("asrii_fb_oauth_state");
    response.cookies.set("asrii_fb_pending_pages", JSON.stringify(encryptedPending), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 10,
    });
    return response;
  } catch (err) {
    redirectTarget.searchParams.set(
      "error",
      err instanceof Error ? err.message : "Facebook OAuth connection failed"
    );
    const response = NextResponse.redirect(redirectTarget);
    response.cookies.delete("asrii_fb_oauth_state");
    return response;
  }
}
