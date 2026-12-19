import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { buildMetaOAuthAuthorizeUrl } from "@/lib/meta/api";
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
 * GET /api/meta/oauth
 * Initiates Option A: Official Meta / Instagram OAuth flow
 */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl?.origin || getAppBaseUrl();
  const appId = getMetaAppId();
  const appSecret = getMetaAppSecret();

  if (!appId || !appSecret) {
    const errorUrl = new URL("/dashboard/connect", origin);
    errorUrl.searchParams.set(
      "error",
      "Official Meta OAuth requires META_APP_ID and META_APP_SECRET environment variables. Use Option B (Developer Token Connect) or configure your Meta App credentials."
    );
    return NextResponse.redirect(errorUrl);
  }

  const state = crypto.randomBytes(24).toString("hex");
  const provider = getMetaLoginProvider();
  const redirectUri = getMetaRedirectUri(origin);

  const authorizeUrl = buildMetaOAuthAuthorizeUrl({
    provider,
    appId,
    redirectUri,
    state,
  });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set("asrii_meta_oauth_state", state, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 10,
  });

  return response;
}
