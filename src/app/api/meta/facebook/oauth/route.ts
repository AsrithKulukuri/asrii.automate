import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAppBaseUrl } from "@/lib/meta/config";
import {
  getFacebookAppId,
  getFacebookAppSecret,
  getFacebookRedirectUri,
} from "@/lib/meta/facebook/config";
import { buildFacebookOAuthUrl } from "@/lib/meta/facebook/oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/facebook/oauth
 * Initiates Official Facebook Login OAuth flow for Page & Messenger permissions.
 */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl?.origin || getAppBaseUrl();
  const appId = getFacebookAppId();
  const appSecret = getFacebookAppSecret();

  if (!appId || !appSecret) {
    const errorUrl = new URL("/dashboard/connect", origin);
    errorUrl.searchParams.set("platform", "facebook");
    errorUrl.searchParams.set(
      "error",
      "Facebook OAuth requires FACEBOOK_APP_ID/FACEBOOK_APP_SECRET (or META_APP_ID/META_APP_SECRET) environment variables."
    );
    return NextResponse.redirect(errorUrl);
  }

  const state = crypto.randomBytes(24).toString("hex");
  const redirectUri = getFacebookRedirectUri(origin);
  const authorizeUrl = buildFacebookOAuthUrl({
    appId,
    redirectUri,
    state,
  });

  console.info("[FB OAuth] Initiating Facebook authorization", {
    redirectUri,
    hasExplicitFacebookAppId: Boolean(process.env.FACEBOOK_APP_ID?.trim()),
  });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set("asrii_fb_oauth_state", state, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 10,
  });

  return response;
}
