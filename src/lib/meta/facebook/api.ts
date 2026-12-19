import { classifyMetaError } from "../errors";
import { debugToken } from "../api";
import {
  FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE,
  FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
  FACEBOOK_REQUIRED_SCOPES,
  FACEBOOK_SUBSCRIBED_FIELDS,
  getFacebookAppId,
  getFacebookAppSecret,
  getFacebookGraphApiVersion,
  getFacebookGraphBaseUrl,
} from "./config";
import type {
  FacebookCommentItem,
  FacebookConversationItem,
  FacebookPageInfo,
  FacebookPermissionValidationResult,
  FacebookPostItem,
  FacebookSendResponse,
  MetaApiErrorResponse,
} from "./types";

const REQUEST_TIMEOUT_MS = 10000;

export class FacebookPageDiscoveryError extends Error {
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "FacebookPageDiscoveryError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

async function facebookGraphFetch<T>(
  endpoint: string,
  options: RequestInit = {},
  customOptions: { timeoutMs?: number; versioned?: boolean } = {}
): Promise<T> {
  const baseUrl = getFacebookGraphBaseUrl();
  const version = getFacebookGraphApiVersion();
  const prefix = customOptions.versioned === false ? baseUrl : `${baseUrl}/${version}`;
  const url = endpoint.startsWith("http")
    ? endpoint
    : `${prefix}${endpoint.startsWith("/") ? "" : "/"}${endpoint}`;

  const controller = new AbortController();
  const timeoutMs = customOptions.timeoutMs || REQUEST_TIMEOUT_MS;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const rawText = await response.text();
    let data: unknown = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        if (!response.ok) {
          throw new Error(`Facebook Graph API HTTP ${response.status}: Non-JSON error response`);
        }
        throw new Error("Facebook Graph API returned invalid JSON response");
      }
    }

    if (
      !response.ok ||
      (data && typeof data === "object" && "error" in data && (data as MetaApiErrorResponse).error)
    ) {
      throw data || new Error(`Facebook Graph API HTTP ${response.status}`);
    }

    return data as T;
  } catch (err) {
    clearTimeout(timeoutId);
    if ((err as Error).name === "AbortError") {
      throw new Error(`Facebook Graph API call timed out after ${timeoutMs}ms`);
    }
    throw err;
  }
}

async function resolveOptionalPageMetadata(
  pageId: string,
  accessToken: string
): Promise<{ category?: string; pictureUrl?: string }> {
  try {
    const details = await facebookGraphFetch<{
      category?: string;
      picture?: { data?: { url?: string } };
    }>(`/${encodeURIComponent(pageId)}?fields=category,picture{url}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return {
      category: details?.category,
      pictureUrl: details?.picture?.data?.url,
    };
  } catch {
    return {};
  }
}

/**
 * Validates a direct Facebook Page Access Token against:
 *   GET https://graph.facebook.com/{version}/me?fields=id,name
 *   Authorization: Bearer PAGE_ACCESS_TOKEN
 *
 * Strictly NEVER calls /me/accounts and never treats a Page Access Token as a User Access Token.
 */
export async function verifyFacebookPageAccessToken(
  pageAccessToken: string,
  options: { expectedPageId?: string; expectedPageName?: string } = {}
): Promise<{ page: FacebookPageInfo; expiresAt: Date | null; tokenType: "PAGE" }> {
  const cleanToken = pageAccessToken.trim();
  if (!cleanToken) {
    throw new FacebookPageDiscoveryError("Facebook Page Access Token is required.");
  }
  if (cleanToken.startsWith("IG")) {
    throw new FacebookPageDiscoveryError(
      "This token starts with IG (Instagram Business Login). Connect it in Integrations > Instagram Accounts instead."
    );
  }

  const baseUrl = getFacebookGraphBaseUrl();
  const apiVersion = getFacebookGraphApiVersion();
  const appId = getFacebookAppId();
  const appSecret = getFacebookAppSecret();
  const hasExplicitFbApp = Boolean(process.env.FACEBOOK_APP_ID?.trim());

  console.info("[FB PageToken] Validating direct Facebook Page Access Token", {
    endpoint: `${baseUrl}/${apiVersion}/me?fields=id,name`,
    ...classifyTokenFormat(cleanToken),
    hasExplicitFacebookAppId: hasExplicitFbApp,
    hasExpectedPageId: Boolean(options.expectedPageId?.trim()),
  });

  // 1. Optional debug_token inspection (strictly checks validity, expiry, ownership, and rejects User tokens)
  let expiresAt: Date | null = null;
  let debugProfileId: string | undefined;
  if (appId && appSecret) {
    try {
      const debug = await debugToken(cleanToken, appId, appSecret);
      if (debug?.data) {
        if (!debug.data.is_valid) {
          throw new FacebookPageDiscoveryError(
            "Meta reports this Facebook Page Access Token is invalid or revoked."
          );
        }
        if (debug.data.expires_at && debug.data.expires_at > 0) {
          expiresAt = new Date(debug.data.expires_at * 1000);
          if (expiresAt.getTime() <= Date.now()) {
            throw new FacebookPageDiscoveryError(
              "Meta reports this Facebook Page Access Token has expired."
            );
          }
        }
        const rawType = String(debug.data.type || "").toUpperCase();
        if (rawType === "USER") {
          throw new FacebookPageDiscoveryError(
            "Received a Facebook User Access Token instead of a Page Access Token. Never pass a User token as a Page token; switch to 'User Access Token' mode or connect via Facebook OAuth."
          );
        }
        if ("profile_id" in debug.data && debug.data.profile_id) {
          debugProfileId = String((debug.data as unknown as { profile_id?: string }).profile_id);
        }
        console.info("[FB PageToken] debug_token verified", {
          debugType: rawType || "UNKNOWN",
          scopesCount: Array.isArray(debug.data.scopes) ? debug.data.scopes.length : 0,
        });
      }
    } catch (err) {
      if (err instanceof FacebookPageDiscoveryError) throw err;
      const classified = classifyMetaError(err);
      console.warn("[FB PageToken] debug_token skipped due to error; validating directly via /me", {
        category: classified.category,
        rawCode: classified.rawCode,
        hasExplicitFacebookAppId: hasExplicitFbApp,
      });
    }
  }

  // 2. Direct Page validation: GET https://graph.facebook.com/{version}/me?fields=id,name
  let mePage: {
    id?: string | number;
    name?: string;
    username?: string;
    account_type?: string;
  };

  try {
    mePage = await facebookGraphFetch("/me?fields=id,name", {
      method: "GET",
      headers: { Authorization: `Bearer ${cleanToken}` },
    });
  } catch (err) {
    const classified = classifyMetaError(err);
    throw new FacebookPageDiscoveryError(`${classified.title}: ${classified.description}`);
  }

  if (!mePage?.id || !mePage?.name) {
    throw new FacebookPageDiscoveryError(
      "Facebook /me response did not return a valid Page id and name."
    );
  }

  if (mePage.username || mePage.account_type) {
    throw new FacebookPageDiscoveryError(
      "This token belongs to an Instagram account, not a Facebook Page. Connect Instagram accounts under Integrations > Instagram Accounts."
    );
  }

  const resolvedId = String(mePage.id).trim();
  const resolvedName = String(mePage.name).trim();

  if (debugProfileId && debugProfileId !== resolvedId) {
    throw new FacebookPageDiscoveryError(
      `Facebook Page token ownership mismatch: token profile ID (${debugProfileId}) does not match Graph /me Page ID (${resolvedId}).`
    );
  }

  if (appId && resolvedId === appId) {
    throw new FacebookPageDiscoveryError(
      `Identifier conflict: ${resolvedId} is your Meta App ID, not a Facebook Page ID.`
    );
  }

  const expectedId = options.expectedPageId?.trim();
  if (expectedId && resolvedId !== expectedId) {
    throw new FacebookPageDiscoveryError(
      `Facebook Page ID mismatch: this Page Access Token belongs to "${resolvedName}" (${resolvedId}), not Page ID ${expectedId}.`
    );
  }

  // Page ID is the primary identity; never reject a valid Page token due to Page name formatting differences
  const expectedName = options.expectedPageName?.trim();
  if (expectedName && resolvedName.toLowerCase() !== expectedName.toLowerCase()) {
    console.info(
      "[FB PageToken] Expected Page name differs from Meta Page name; storing canonical Meta Page name",
      {
        pageId: resolvedId,
        metaPageName: resolvedName,
      }
    );
  }

  const optionalMeta = await resolveOptionalPageMetadata(resolvedId, cleanToken);

  console.info("[FB PageToken] Direct /me?fields=id,name validation succeeded", {
    pageId: resolvedId,
    hasCategory: Boolean(optionalMeta.category),
  });

  return {
    tokenType: "PAGE",
    expiresAt,
    page: {
      id: resolvedId,
      name: resolvedName,
      category: optionalMeta.category,
      pictureUrl: optionalMeta.pictureUrl,
      accessToken: cleanToken,
    },
  };
}

/**
 * Discovers Facebook Pages administered by a Facebook User Access Token via OAuth (/me/accounts).
 * Strictly for Facebook USER tokens (never invoke this on a Page Access Token).
 */
export async function discoverFacebookPagesFromUserToken(
  userAccessToken: string
): Promise<{ tokenType: "USER"; pages: FacebookPageInfo[]; expiresAt: Date | null }> {
  const cleanToken = userAccessToken.trim();
  if (!cleanToken) {
    throw new FacebookPageDiscoveryError("Facebook User access token is required.");
  }
  if (cleanToken.startsWith("IG")) {
    throw new FacebookPageDiscoveryError(
      "This token starts with IG (Instagram Business Login). Connect it in Integrations > Instagram Accounts instead."
    );
  }

  const baseUrl = getFacebookGraphBaseUrl();
  const apiVersion = getFacebookGraphApiVersion();
  const appId = getFacebookAppId();
  const appSecret = getFacebookAppSecret();
  let expiresAt: Date | null = null;

  console.info("[FB UserToken] Discovering Pages via /me/accounts", {
    endpoint: `${baseUrl}/${apiVersion}/me/accounts`,
    ...classifyTokenFormat(cleanToken),
  });

  if (appId && appSecret) {
    try {
      const debug = await debugToken(cleanToken, appId, appSecret);
      if (debug?.data) {
        if (!debug.data.is_valid) {
          throw new FacebookPageDiscoveryError("Meta reports this Facebook token is invalid or revoked.");
        }
        if (debug.data.expires_at && debug.data.expires_at > 0) {
          expiresAt = new Date(debug.data.expires_at * 1000);
          if (expiresAt.getTime() <= Date.now()) {
            throw new FacebookPageDiscoveryError("Meta reports this Facebook access token has expired.");
          }
        }
        if (String(debug.data.type || "").toUpperCase() === "PAGE") {
          throw new FacebookPageDiscoveryError(
            "Received a Page Access Token; use direct Page Access Token validation instead of User /me/accounts."
          );
        }
      }
    } catch (err) {
      if (err instanceof FacebookPageDiscoveryError) throw err;
    }
  }

  try {
    let accountsRes: {
      data?: Array<{
        id: string;
        name: string;
        category?: string;
        access_token?: string;
        picture?: { data?: { url?: string } };
        tasks?: string[];
      }>;
    };

    try {
      accountsRes = await facebookGraphFetch(
        "/me/accounts?fields=id,name,category,access_token,picture{url},tasks&limit=50",
        { headers: { Authorization: `Bearer ${cleanToken}` } }
      );
    } catch (richFieldsErr) {
      const richMsg =
        typeof richFieldsErr === "object" &&
        richFieldsErr !== null &&
        "error" in richFieldsErr &&
        (richFieldsErr as { error?: { message?: string } }).error?.message
          ? String((richFieldsErr as { error?: { message?: string } }).error?.message)
          : "";
      if (
        richMsg &&
        !/\(accounts\)/i.test(richMsg) &&
        /nonexisting field|nonexistent field/i.test(richMsg)
      ) {
        accountsRes = await facebookGraphFetch(
          "/me/accounts?fields=id,name,access_token&limit=50",
          { headers: { Authorization: `Bearer ${cleanToken}` } }
        );
      } else {
        throw richFieldsErr;
      }
    }

    const pages: FacebookPageInfo[] = (accountsRes?.data || [])
      .filter((p) => Boolean(p?.id && p?.name))
      .map((p) => ({
        id: String(p.id),
        name: p.name,
        category: p.category,
        pictureUrl: p.picture?.data?.url,
        accessToken: p.access_token || cleanToken,
        tasks: Array.isArray(p.tasks) ? p.tasks : undefined,
      }));

    if (pages.length === 0) {
      throw new FacebookPageDiscoveryError(
        "No Facebook Pages were returned from /me/accounts. Ensure your Facebook account is a Page Admin (roadfacing.com) and pages_show_list + Page access were granted."
      );
    }

    return {
      tokenType: "USER",
      expiresAt,
      pages,
    };
  } catch (err) {
    if (err instanceof FacebookPageDiscoveryError) throw err;
    const classified = classifyMetaError(err);
    throw new FacebookPageDiscoveryError(`${classified.title}: ${classified.description}`);
  }
}

export async function fetchFacebookPageProfile(
  pageId: string,
  accessToken: string
): Promise<FacebookPageInfo> {
  const data = await facebookGraphFetch<{
    id: string;
    name: string;
    category?: string;
    picture?: { data?: { url?: string } };
  }>(`/${encodeURIComponent(pageId)}?fields=id,name,category,picture{url}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return {
    id: String(data.id),
    name: data.name,
    category: data.category,
    pictureUrl: data.picture?.data?.url,
  };
}

function classifyTokenFormat(token: string): { tokenLength: number; tokenFormat: "EAA" | "IG" | "OTHER" } {
  const t = token.trim();
  return {
    tokenLength: t.length,
    tokenFormat: t.startsWith("EAA") ? "EAA" : t.startsWith("IG") ? "IG" : "OTHER",
  };
}

/**
 * Validates granted Facebook Page permissions using debug_token, /me/permissions (User tokens only),
 * or real Page Graph API capability probes.
 */
export async function validateFacebookPagePermissions(
  accessToken: string,
  pageId: string,
  options: { tokenType?: "PAGE" | "USER" } = {}
): Promise<FacebookPermissionValidationResult> {
  const required = [...FACEBOOK_REQUIRED_SCOPES];
  let expiresAt: Date | null = null;
  let grantedScopes: string[] = [];
  let verifiedVia: FacebookPermissionValidationResult["verifiedVia"] = "unverified";
  let tokenType: FacebookPermissionValidationResult["tokenType"] =
    options.tokenType || "UNKNOWN";
  let resolvedPageId: string | undefined;

  const appId = getFacebookAppId();
  const appSecret = getFacebookAppSecret();

  if (appId && appSecret) {
    try {
      const debug = await debugToken(accessToken, appId, appSecret);
      if (debug?.data) {
        const rawType = String(debug.data.type || "").toUpperCase();
        if (rawType === "PAGE") tokenType = "PAGE";
        else if (rawType === "USER") tokenType = "USER";

        if ("profile_id" in debug.data && debug.data.profile_id) {
          resolvedPageId = String((debug.data as unknown as { profile_id?: string }).profile_id);
        }

        if (!debug.data.is_valid) {
          return {
            valid: false,
            grantedScopes: [],
            missingScopes: required,
            missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
            verifiedVia: "debug_token",
            tokenType,
            resolvedPageId,
            error: "Meta reports this Facebook Page access token is invalid or revoked.",
          };
        }

        if (debug.data.expires_at && debug.data.expires_at > 0) {
          expiresAt = new Date(debug.data.expires_at * 1000);
          if (expiresAt.getTime() <= Date.now()) {
            return {
              valid: false,
              grantedScopes: debug.data.scopes || [],
              missingScopes: required,
              missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
              verifiedVia: "debug_token",
              tokenType,
              resolvedPageId,
              expiresAt,
              error: "Facebook Page access token has expired.",
            };
          }
        }

        if (Array.isArray(debug.data.scopes) && debug.data.scopes.length > 0) {
          grantedScopes = debug.data.scopes;
          verifiedVia = "debug_token";
        }
      }
    } catch {
      // Continue to capability probes below
    }
  }

  // Only Facebook User tokens support /me/permissions; Page tokens must skip straight to capability probes
  if (grantedScopes.length === 0 && tokenType === "USER") {
    try {
      const perms = await facebookGraphFetch<{
        data?: Array<{ permission: string; status: string }>;
      }>("/me/permissions", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (Array.isArray(perms?.data) && perms.data.length > 0) {
        grantedScopes = perms.data
          .filter((p) => p.status === "granted")
          .map((p) => p.permission);
        verifiedVia = "me_permissions";
      }
    } catch {
      // Run capability probes below
    }
  }

  if (resolvedPageId && resolvedPageId !== pageId) {
    return {
      valid: false,
      grantedScopes: [],
      missingScopes: required,
      missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
      verifiedVia: verifiedVia === "unverified" ? "debug_token" : verifiedVia,
      tokenType,
      resolvedPageId,
      expiresAt,
      error: `Token ownership mismatch: this token belongs to Page ID ${resolvedPageId}, not ${pageId}.`,
    };
  }

  if (grantedScopes.length > 0) {
    const scopeSet = new Set(grantedScopes);
    const missing = required.filter((s) => !scopeSet.has(s));
    const missingRecommendedCommentScopes = scopeSet.has(FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE)
      ? []
      : [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE];

    return {
      valid: missing.length === 0,
      grantedScopes,
      missingScopes: missing,
      missingRecommendedCommentScopes,
      verifiedVia,
      tokenType,
      resolvedPageId,
      expiresAt,
      error:
        missing.length > 0
          ? `Missing required Facebook Page permissions: ${missing.join(", ")}`
          : undefined,
    };
  }

  // Real capability probes against Graph API endpoints
  const probedScopes = new Set<string>();
  const missingScopes: string[] = [];

  try {
    let probedPage: { id?: string | number; name?: string } | undefined;
    try {
      probedPage = await facebookGraphFetch<{ id?: string | number; name?: string }>(
        `/${encodeURIComponent(pageId)}?fields=id,name,category`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
    } catch (richPageErr) {
      const richClass = classifyMetaError(richPageErr);
      if (richClass.category === "EXPIRED_TOKEN" || richClass.category === "INVALID_TOKEN") {
        throw richPageErr;
      }
      probedPage = await facebookGraphFetch<{ id?: string | number; name?: string }>(
        `/${encodeURIComponent(pageId)}?fields=id,name`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
    }
    if (probedPage?.id && String(probedPage.id).trim() !== pageId) {
      return {
        valid: false,
        grantedScopes: [],
        missingScopes: required,
        missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
        verifiedVia: "capability_probes",
        tokenType,
        resolvedPageId: String(probedPage.id).trim(),
        expiresAt,
        error: `Token ownership mismatch: Graph API returned Page ID ${String(probedPage.id).trim()}, expected ${pageId}.`,
      };
    }
    probedScopes.add("pages_show_list");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") {
      return {
        valid: false,
        grantedScopes: [],
        missingScopes: required,
        missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
        verifiedVia: "capability_probes",
        tokenType,
        resolvedPageId,
        expiresAt,
        error: `${classified.title}: ${classified.description}`,
      };
    }
    missingScopes.push("pages_show_list");
  }

  // Probe pages_messaging
  try {
    await facebookGraphFetch(
      `/${encodeURIComponent(pageId)}/conversations?platform=messenger&limit=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    probedScopes.add("pages_messaging");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") {
      return {
        valid: false,
        grantedScopes: Array.from(probedScopes),
        missingScopes: required,
        missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
        verifiedVia: "capability_probes",
        tokenType,
        resolvedPageId,
        expiresAt,
        error: `${classified.title}: ${classified.description}`,
      };
    }
    if (classified.category === "MISSING_PERMISSIONS") {
      missingScopes.push("pages_messaging");
    }
  }

  // Probe pages_manage_metadata
  try {
    await facebookGraphFetch(`/${encodeURIComponent(pageId)}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    probedScopes.add("pages_manage_metadata");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "MISSING_PERMISSIONS") {
      missingScopes.push("pages_manage_metadata");
    }
  }

  // Probe pages_read_engagement
  try {
    await facebookGraphFetch(`/${encodeURIComponent(pageId)}/posts?fields=id&limit=1`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    probedScopes.add("pages_read_engagement");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "MISSING_PERMISSIONS") {
      missingScopes.push("pages_read_engagement");
    }
  }

  const dedupedMissing = required.filter((r) => missingScopes.includes(r));

  return {
    valid: dedupedMissing.length === 0,
    grantedScopes: Array.from(probedScopes),
    missingScopes: dedupedMissing,
    missingRecommendedCommentScopes: [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE],
    verifiedVia: "capability_probes",
    tokenType,
    resolvedPageId,
    expiresAt,
    error:
      dedupedMissing.length > 0
        ? `Missing required Facebook permissions: ${dedupedMissing.join(", ")}`
        : undefined,
  };
}

export async function subscribeFacebookPageWebhooks(
  pageId: string,
  accessToken: string,
  fields: readonly string[] = FACEBOOK_SUBSCRIBED_FIELDS
): Promise<{ subscribed: boolean; fields: string[]; details?: string }> {
  try {
    await facebookGraphFetch<{ success?: boolean }>(
      `/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=${fields.join(",")}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    return { subscribed: true, fields: [...fields] };
  } catch (err) {
    const classified = classifyMetaError(err);
    return {
      subscribed: false,
      fields: [],
      details: `${classified.title}: ${classified.description}`,
    };
  }
}

export async function getFacebookPageWebhookSubscriptions(
  pageId: string,
  accessToken: string
): Promise<Array<{ id: string; name?: string; subscribed_fields: string[] }>> {
  const res = await facebookGraphFetch<{
    data?: Array<{ id: string; name?: string; subscribed_fields?: string[] }>;
  }>(`/${encodeURIComponent(pageId)}/subscribed_apps`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return (res?.data || []).map((item) => ({
    id: String(item.id),
    name: item.name,
    subscribed_fields: Array.isArray(item.subscribed_fields) ? item.subscribed_fields : [],
  }));
}

export async function unsubscribeFacebookPageWebhooks(
  pageId: string,
  accessToken: string
): Promise<boolean> {
  try {
    await facebookGraphFetch<{ success?: boolean }>(
      `/${encodeURIComponent(pageId)}/subscribed_apps`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a Messenger reply to a Page-Scoped User ID (PSID) within the 24-hour standard messaging window.
 */
export async function sendMessengerMessage(
  pageId: string,
  recipientPsid: string,
  text: string,
  accessToken: string
): Promise<FacebookSendResponse> {
  if (!pageId || !recipientPsid || !text || !accessToken) {
    throw new Error("Missing required parameters for Facebook Messenger reply");
  }

  try {
    return await facebookGraphFetch<FacebookSendResponse>(
      `/${encodeURIComponent(pageId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          recipient: { id: recipientPsid },
          messaging_type: "RESPONSE",
          message: { text },
        }),
      }
    );
  } catch (error) {
    const classified = classifyMetaError(error);
    throw {
      ...classified,
      originalError: error,
    };
  }
}

/**
 * Sends a private Messenger reply to a Facebook Page comment (within 7 days of comment creation).
 */
export async function sendFacebookCommentPrivateReply(
  pageId: string,
  commentId: string,
  text: string,
  accessToken: string
): Promise<FacebookSendResponse> {
  if (!pageId || !commentId || !text || !accessToken) {
    throw new Error("Missing required parameters for Facebook comment private reply");
  }

  try {
    return await facebookGraphFetch<FacebookSendResponse>(
      `/${encodeURIComponent(pageId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          recipient: { comment_id: commentId },
          message: { text },
        }),
      }
    );
  } catch (error) {
    const classified = classifyMetaError(error);
    throw {
      ...classified,
      originalError: error,
    };
  }
}

/**
 * Publishes a public reply directly under a Facebook Page comment (POST /{comment_id}/comments).
 */
export async function sendFacebookPublicCommentReply(
  commentId: string,
  message: string,
  accessToken: string
): Promise<{ id: string }> {
  if (!commentId || !message || !accessToken) {
    throw new Error("Missing required parameters for Facebook public comment reply");
  }

  try {
    return await facebookGraphFetch<{ id: string }>(
      `/${encodeURIComponent(commentId)}/comments`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ message }),
      }
    );
  } catch (error) {
    const classified = classifyMetaError(error);
    throw {
      ...classified,
      originalError: error,
    };
  }
}

/**
 * Passes Messenger thread control to a human agent receiver (e.g. Meta Page Inbox App ID 263902037430900).
 */
export async function passMessengerThreadControl(
  pageId: string,
  recipientPsid: string,
  targetAppId: string | undefined,
  accessToken: string,
  metadata?: string
): Promise<{ success: boolean }> {
  if (!pageId || !recipientPsid || !accessToken) {
    throw new Error("Missing required parameters for Messenger handover");
  }

  try {
    return await facebookGraphFetch<{ success: boolean }>(
      `/${encodeURIComponent(pageId)}/pass_thread_control`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          recipient: { id: recipientPsid },
          target_app_id: targetAppId || FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
          ...(metadata ? { metadata } : {}),
        }),
      }
    );
  } catch (error) {
    const classified = classifyMetaError(error);
    throw {
      ...classified,
      originalError: error,
    };
  }
}

/**
 * Takes Messenger thread control back from a secondary receiver.
 */
export async function takeMessengerThreadControl(
  pageId: string,
  recipientPsid: string,
  accessToken: string,
  metadata?: string
): Promise<{ success: boolean }> {
  if (!pageId || !recipientPsid || !accessToken) {
    throw new Error("Missing required parameters to resume Messenger thread control");
  }

  try {
    return await facebookGraphFetch<{ success: boolean }>(
      `/${encodeURIComponent(pageId)}/take_thread_control`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          recipient: { id: recipientPsid },
          ...(metadata ? { metadata } : {}),
        }),
      }
    );
  } catch (error) {
    const classified = classifyMetaError(error);
    throw {
      ...classified,
      originalError: error,
    };
  }
}

interface RawFacebookPostNode {
  id: string;
  message?: string;
  created_time?: string;
  permalink_url?: string;
  full_picture?: string;
  comments?: { summary?: { total_count?: number } };
  attachments?: {
    data?: Array<{
      media_type?: string;
      type?: string;
      url?: string;
    }>;
  };
}

function classifyFacebookPostType(p: RawFacebookPostNode): {
  mediaType: FacebookPostItem["mediaType"];
  mediaProductType: FacebookPostItem["mediaProductType"];
} {
  const permalink = (p.permalink_url || "").toLowerCase();
  const attachment = p.attachments?.data?.[0];
  const attMedia = (attachment?.media_type || "").toLowerCase();
  const attType = (attachment?.type || "").toLowerCase();
  const attUrl = (attachment?.url || "").toLowerCase();

  if (
    permalink.includes("/reel") ||
    attUrl.includes("/reel") ||
    attType.includes("reel")
  ) {
    return { mediaType: "REEL", mediaProductType: "REELS" };
  }
  if (attMedia === "video" || attType.includes("video")) {
    return { mediaType: "VIDEO", mediaProductType: "POST" };
  }
  if (attMedia === "photo" || attType === "photo" || attType === "album") {
    return { mediaType: "PHOTO", mediaProductType: "POST" };
  }
  return { mediaType: "POST", mediaProductType: "POST" };
}

function extractNumericSuffix(id: string): string {
  const idx = id.lastIndexOf("_");
  return idx >= 0 ? id.slice(idx + 1) : id;
}

export async function fetchFacebookPagePosts(
  pageId: string,
  accessToken: string,
  options: { after?: string; limit?: number } = {}
): Promise<{ posts: FacebookPostItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit || 20, 1), 50);
  const buildParams = (includeAttachments: boolean) => {
    const params = new URLSearchParams({
      fields: includeAttachments
        ? "id,message,created_time,permalink_url,full_picture,attachments{media_type,type,url},comments.summary(true).limit(0)"
        : "id,message,created_time,permalink_url,full_picture,comments.summary(true).limit(0)",
      limit: String(limit),
    });
    if (options.after) params.set("after", options.after);
    return params;
  };

  try {
    let res: {
      data?: RawFacebookPostNode[];
      paging?: { cursors?: { after?: string }; next?: string };
    };
    try {
      res = await facebookGraphFetch(`/${encodeURIComponent(pageId)}/posts?${buildParams(true).toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (richErr) {
      const classified = classifyMetaError(richErr);
      if (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") {
        throw richErr;
      }
      res = await facebookGraphFetch(`/${encodeURIComponent(pageId)}/posts?${buildParams(false).toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    }

    return {
      posts: (res?.data || []).map((p) => {
        const classifiedType = classifyFacebookPostType(p);
        return {
          id: String(p.id),
          message: p.message,
          createdTime: p.created_time,
          permalinkUrl: p.permalink_url,
          pictureUrl: p.full_picture,
          commentsCount: p.comments?.summary?.total_count,
          ...classifiedType,
        };
      }),
      nextCursor: res?.paging?.next ? res?.paging?.cursors?.after || null : null,
    };
  } catch (error) {
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}

export async function fetchFacebookPageReels(
  pageId: string,
  accessToken: string,
  options: { after?: string; limit?: number } = {}
): Promise<{ reels: FacebookPostItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit || 20, 1), 50);
  const buildParams = (includeThumbnails: boolean) => {
    const params = new URLSearchParams({
      fields: includeThumbnails
        ? "id,description,created_time,permalink_url,thumbnails,updated_time"
        : "id,description,created_time,permalink_url",
      limit: String(limit),
    });
    if (options.after) params.set("after", options.after);
    return params;
  };

  let res: {
    data?: Array<{
      id: string;
      description?: string;
      created_time?: string;
      updated_time?: string;
      permalink_url?: string;
      thumbnails?: { data?: Array<{ uri?: string; is_preferred?: boolean }> };
    }>;
    paging?: { cursors?: { after?: string }; next?: string };
  };

  try {
    res = await facebookGraphFetch(
      `/${encodeURIComponent(pageId)}/video_reels?${buildParams(true).toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
  } catch (richErr) {
    const classified = classifyMetaError(richErr);
    if (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") {
      throw richErr;
    }
    res = await facebookGraphFetch(
      `/${encodeURIComponent(pageId)}/video_reels?${buildParams(false).toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
  }

  return {
    reels: (res?.data || []).map((r) => {
      const thumb =
        r.thumbnails?.data?.find((t) => t.is_preferred)?.uri || r.thumbnails?.data?.[0]?.uri;
      const reelId = String(r.id);
      return {
        id: reelId,
        videoId: reelId,
        message: r.description,
        createdTime: r.created_time || r.updated_time,
        permalinkUrl: r.permalink_url || `https://www.facebook.com/reel/${reelId}/`,
        pictureUrl: thumb,
        mediaType: "REEL",
        mediaProductType: "REELS",
      };
    }),
    nextCursor: res?.paging?.next ? res?.paging?.cursors?.after || null : null,
  };
}

/**
 * Fetches both Facebook Page Posts (/posts) and Facebook Page Reels (/video_reels),
 * merging duplicates by numeric object suffix so Reels keep Page post IDs if present
 * and non-reel feeds never fail if video_reels is unavailable.
 */
export async function fetchFacebookPageMedia(
  pageId: string,
  accessToken: string,
  options: { after?: string; limit?: number; includeReels?: boolean } = {}
): Promise<{ posts: FacebookPostItem[]; nextCursor: string | null }> {
  const includeReels = options.includeReels !== false && !options.after;
  const [postsResult, reelsResult] = await Promise.allSettled([
    fetchFacebookPagePosts(pageId, accessToken, options),
    includeReels
      ? fetchFacebookPageReels(pageId, accessToken, { limit: options.limit })
      : Promise.resolve({ reels: [], nextCursor: null }),
  ]);

  if (postsResult.status === "rejected" && reelsResult.status === "rejected") {
    throw postsResult.reason;
  }

  const basePosts = postsResult.status === "fulfilled" ? postsResult.value.posts : [];
  const nextCursor = postsResult.status === "fulfilled" ? postsResult.value.nextCursor : null;
  const rawReels = reelsResult.status === "fulfilled" ? reelsResult.value.reels : [];

  const merged: FacebookPostItem[] = [...basePosts];
  const indexBySuffix = new Map<string, number>();
  merged.forEach((item, idx) => {
    indexBySuffix.set(extractNumericSuffix(item.id), idx);
  });

  for (const reel of rawReels) {
    const suffix = extractNumericSuffix(reel.id);
    const existingIdx = indexBySuffix.get(suffix);
    if (existingIdx !== undefined) {
      const existing = merged[existingIdx];
      merged[existingIdx] = {
        ...existing,
        mediaType: "REEL",
        mediaProductType: "REELS",
        videoId: reel.id,
        message: existing.message || reel.message,
        pictureUrl: existing.pictureUrl || reel.pictureUrl,
        permalinkUrl: existing.permalinkUrl || reel.permalinkUrl,
      };
    } else {
      indexBySuffix.set(suffix, merged.length);
      merged.push(reel);
    }
  }

  merged.sort((a, b) => {
    const ta = a.createdTime ? new Date(a.createdTime).getTime() : 0;
    const tb = b.createdTime ? new Date(b.createdTime).getTime() : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  return { posts: merged, nextCursor };
}

export async function fetchFacebookPostComments(
  postId: string,
  accessToken: string,
  options: { limit?: number } = {}
): Promise<FacebookCommentItem[]> {
  const limit = Math.min(Math.max(options.limit || 20, 1), 50);
  try {
    const res = await facebookGraphFetch<{
      data?: Array<{
        id: string;
        message?: string;
        created_time?: string;
        from?: { id?: string; name?: string };
      }>;
    }>(
      `/${encodeURIComponent(postId)}/comments?fields=id,message,created_time,from{id,name}&limit=${limit}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    return (res?.data || [])
      .filter((c) => Boolean(c.id && c.message))
      .map((c) => ({
        id: String(c.id),
        message: String(c.message || ""),
        fromId: c.from?.id ? String(c.from.id) : undefined,
        fromName: c.from?.name || "Facebook User",
        createdTime: c.created_time,
      }));
  } catch (error) {
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}

export async function fetchFacebookConversations(
  pageId: string,
  accessToken: string,
  options: { limit?: number } = {}
): Promise<FacebookConversationItem[]> {
  const limit = Math.min(Math.max(options.limit || 15, 1), 50);
  try {
    const res = await facebookGraphFetch<{
      data?: Array<{
        id: string;
        updated_time?: string;
        snippet?: string;
        participants?: { data?: Array<{ id?: string; name?: string }> };
      }>;
    }>(
      `/${encodeURIComponent(pageId)}/conversations?platform=messenger&fields=id,updated_time,snippet,participants&limit=${limit}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    return (res?.data || []).map((c) => {
      const otherParticipant = (c.participants?.data || []).find((p) => p.id !== pageId);
      return {
        id: String(c.id),
        updatedTime: c.updated_time,
        snippet: c.snippet,
        participantPsid: otherParticipant?.id ? String(otherParticipant.id) : undefined,
        participantName: otherParticipant?.name,
      };
    });
  } catch (error) {
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}
