import { classifyMetaError } from "../errors";
import type { MetaOAuthResponse } from "../types";
import { FACEBOOK_REQUIRED_SCOPES, getFacebookGraphApiVersion } from "./config";

export function buildFacebookOAuthUrl(options: {
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const version = getFacebookGraphApiVersion();
  const params = new URLSearchParams({
    client_id: options.appId,
    redirect_uri: options.redirectUri,
    response_type: "code",
    scope: FACEBOOK_REQUIRED_SCOPES.join(","),
    state: options.state,
  });

  return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
}

/**
 * Exchanges a Facebook OAuth authorization code for a short-lived User token,
 * then immediately exchanges it for a 60-day long-lived User token so derived
 * Page Access Tokens returned by /me/accounts do not short-expire.
 */
export async function exchangeFacebookOAuthCode(options: {
  code: string;
  appId: string;
  appSecret: string;
  redirectUri: string;
}): Promise<{ accessToken: string; expiresAt: Date | null }> {
  const version = getFacebookGraphApiVersion();
  const cleanCode = options.code.replace(/#_$/, "").trim();

  const shortUrl =
    `https://graph.facebook.com/${version}/oauth/access_token?` +
    new URLSearchParams({
      client_id: options.appId,
      redirect_uri: options.redirectUri,
      client_secret: options.appSecret,
      code: cleanCode,
    }).toString();

  const shortRes = await fetch(shortUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const shortData = (await shortRes.json()) as MetaOAuthResponse & { error?: unknown };
  if (!shortRes.ok || !shortData?.access_token) {
    const classified = classifyMetaError(shortData);
    throw new Error(`${classified.title}: ${classified.description}`);
  }

  try {
    const longUrl =
      `https://graph.facebook.com/${version}/oauth/access_token?` +
      new URLSearchParams({
        grant_type: "fb_exchange_token",
        client_id: options.appId,
        client_secret: options.appSecret,
        fb_exchange_token: shortData.access_token,
      }).toString();

    const longRes = await fetch(longUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const longData = (await longRes.json()) as MetaOAuthResponse;
    if (longRes.ok && longData?.access_token) {
      return {
        accessToken: longData.access_token,
        expiresAt: longData.expires_in
          ? new Date(Date.now() + longData.expires_in * 1000)
          : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
      };
    }
  } catch {
    // Fallback to initial User token if long-lived exchange isn't applicable
  }

  return {
    accessToken: shortData.access_token,
    expiresAt: shortData.expires_in
      ? new Date(Date.now() + shortData.expires_in * 1000)
      : null,
  };
}
