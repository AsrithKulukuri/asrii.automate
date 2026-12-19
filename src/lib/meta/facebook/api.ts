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

/**
 * Discovers Facebook Pages accessible by a User Access Token (/me/accounts) or a direct Page Access Token (/me).
 * Strictly distinguishes Facebook Page IDs from App IDs, Facebook User IDs, and Instagram Professional IDs.
 */
export async function discoverFacebookPages(
  accessToken: string
): Promise<{ tokenType: "PAGE" | "USER" | "UNKNOWN"; pages: FacebookPageInfo[]; expiresAt: Date | null }> {
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    throw new FacebookPageDiscoveryError("Facebook access token is required.");
  }
  if (cleanToken.startsWith("IG")) {
    throw new FacebookPageDiscoveryError(
      "This token starts with IG (Instagram Business Login). Connect it in Integrations > Instagram Accounts instead."
    );
  }

  const appId = getFacebookAppId();
  const appSecret = getFacebookAppSecret();
  let detectedType: "PAGE" | "USER" | "UNKNOWN" = "UNKNOWN";
  let expiresAt: Date | null = null;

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
        const rawType = String(debug.data.type || "").toUpperCase();
        if (rawType === "PAGE") detectedType = "PAGE";
        else if (rawType === "USER") detectedType = "USER";
      }
    } catch (err) {
      if (err instanceof FacebookPageDiscoveryError) throw err;
    }
  }

  // Try Page /me first when token metadata explicitly reports PAGE
  if (detectedType === "PAGE") {
    const mePage = await facebookGraphFetch<{
      id: string;
      name: string;
      category?: string;
      picture?: { data?: { url?: string } };
    }>("/me?fields=id,name,category,picture{url}", {
      headers: { Authorization: `Bearer ${cleanToken}` },
    });

    if (!mePage?.id || !mePage?.name) {
      throw new FacebookPageDiscoveryError("Token did not resolve to a valid Facebook Page.");
    }
    if (appId && String(mePage.id) === appId) {
      throw new FacebookPageDiscoveryError(
        `Identifier conflict: ${mePage.id} is your Meta App ID, not a Facebook Page ID.`
      );
    }

    return {
      tokenType: "PAGE",
      expiresAt,
      pages: [
        {
          id: String(mePage.id),
          name: mePage.name,
          category: mePage.category,
          pictureUrl: mePage.picture?.data?.url,
          accessToken: cleanToken,
        },
      ],
    };
  }

  // Try /me/accounts (Facebook User token with pages_show_list)
  try {
    const accountsRes = await facebookGraphFetch<{
      data?: Array<{
        id: string;
        name: string;
        category?: string;
        access_token?: string;
        picture?: { data?: { url?: string } };
        tasks?: string[];
      }>;
    }>("/me/accounts?fields=id,name,category,access_token,picture{url},tasks&limit=50", {
      headers: { Authorization: `Bearer ${cleanToken}` },
    });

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

    if (pages.length > 0) {
      return {
        tokenType: "USER",
        expiresAt,
        pages,
      };
    }

    throw new FacebookPageDiscoveryError(
      "No Facebook Pages were returned from /me/accounts. Grant pages_show_list and select at least one Facebook Page during authorization."
    );
  } catch (accountsErr) {
    if (accountsErr instanceof FacebookPageDiscoveryError) {
      throw accountsErr;
    }

    // Fallback: if the caller pasted a direct Page Access Token without debug_token credentials,
    // /me/accounts fails with #100 on Page node. Query /me?fields=id,name,category,picture{url}.
    try {
      const pageProfile = await facebookGraphFetch<{
        id: string;
        name?: string;
        category?: string;
        picture?: { data?: { url?: string } };
      }>("/me?fields=id,name,category,picture{url}", {
        headers: { Authorization: `Bearer ${cleanToken}` },
      });

      if (pageProfile?.id && pageProfile?.name && pageProfile.category !== undefined) {
        if (appId && String(pageProfile.id) === appId) {
          throw new FacebookPageDiscoveryError(
            `Identifier conflict: ${pageProfile.id} is your Meta App ID, not a Facebook Page ID.`
          );
        }
        return {
          tokenType: "PAGE",
          expiresAt,
          pages: [
            {
              id: String(pageProfile.id),
              name: pageProfile.name,
              category: pageProfile.category,
              pictureUrl: pageProfile.picture?.data?.url,
              accessToken: cleanToken,
            },
          ],
        };
      }

      throw new FacebookPageDiscoveryError(
        "This token belongs to a Facebook User without a selected Page Token or pages_show_list permission. Generate a Page Access Token or authorize via Facebook OAuth."
      );
    } catch (fallbackErr) {
      if (fallbackErr instanceof FacebookPageDiscoveryError) {
        throw fallbackErr;
      }
      const classified = classifyMetaError(accountsErr);
      throw new FacebookPageDiscoveryError(`${classified.title}: ${classified.description}`);
    }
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

/**
 * Validates granted Facebook Page permissions using debug_token, /me/permissions, or real capability probes.
 */
export async function validateFacebookPagePermissions(
  accessToken: string,
  pageId: string
): Promise<FacebookPermissionValidationResult> {
  const required = [...FACEBOOK_REQUIRED_SCOPES];
  let expiresAt: Date | null = null;
  let grantedScopes: string[] = [];
  let verifiedVia: FacebookPermissionValidationResult["verifiedVia"] = "unverified";
  let tokenType: FacebookPermissionValidationResult["tokenType"] = "UNKNOWN";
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
      // Continue to /me/permissions or capability probes
    }
  }

  if (grantedScopes.length === 0) {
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
      // Page tokens do not support /me/permissions; run capability probes below
    }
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
    await facebookGraphFetch(`/${encodeURIComponent(pageId)}?fields=id,name,category`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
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

export async function fetchFacebookPagePosts(
  pageId: string,
  accessToken: string,
  options: { after?: string; limit?: number } = {}
): Promise<{ posts: FacebookPostItem[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit || 20, 1), 50);
  const params = new URLSearchParams({
    fields: "id,message,created_time,permalink_url,full_picture,comments.summary(true).limit(0)",
    limit: String(limit),
  });
  if (options.after) params.set("after", options.after);

  try {
    const res = await facebookGraphFetch<{
      data?: Array<{
        id: string;
        message?: string;
        created_time?: string;
        permalink_url?: string;
        full_picture?: string;
        comments?: { summary?: { total_count?: number } };
      }>;
      paging?: { cursors?: { after?: string }; next?: string };
    }>(`/${encodeURIComponent(pageId)}/posts?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return {
      posts: (res?.data || []).map((p) => ({
        id: String(p.id),
        message: p.message,
        createdTime: p.created_time,
        permalinkUrl: p.permalink_url,
        pictureUrl: p.full_picture,
        commentsCount: p.comments?.summary?.total_count,
      })),
      nextCursor: res?.paging?.next ? res?.paging?.cursors?.after || null : null,
    };
  } catch (error) {
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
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
