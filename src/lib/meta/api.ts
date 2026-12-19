import {
  MetaDebugTokenResponse,
  MetaOAuthResponse,
  InstagramAccountInfo,
  InstagramMediaItem,
  InstagramCommentItem,
  MetaSendMessageResponse,
  MetaApiErrorResponse,
  MetaPrivateReplyRequest,
  MetaDirectMessageRequest,
  PermissionValidationResult,
} from "./types";
import { classifyMetaError } from "./errors";
import {
  MetaLoginProvider,
  detectTokenProvider,
  getGraphBaseUrl,
  getMetaApiVersion,
  getMetaAppId,
  getMetaAppSecret,
  getRequiredScopes,
  hasBasicPermission,
  hasCommentsPermission,
  hasMessagingPermission,
} from "./config";

const REQUEST_TIMEOUT_MS = 10000;

interface FetchOptions {
  timeoutMs?: number;
  baseUrl?: string;
  versioned?: boolean;
  provider?: MetaLoginProvider;
}

async function graphFetch<T>(
  endpoint: string,
  options: RequestInit = {},
  customOptions: FetchOptions = {}
): Promise<T> {
  const baseUrl = customOptions.baseUrl || getGraphBaseUrl(customOptions.provider);
  const version = getMetaApiVersion();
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
          throw new Error(`Meta Graph API HTTP ${response.status}: Non-JSON error response`);
        }
        throw new Error("Meta Graph API returned invalid JSON response");
      }
    }

    if (!response.ok || (data && typeof data === "object" && "error" in data && (data as MetaApiErrorResponse).error)) {
      throw data || new Error(`Meta Graph API HTTP ${response.status}`);
    }

    return data as T;
  } catch (err) {
    clearTimeout(timeoutId);
    if ((err as Error).name === "AbortError") {
      throw new Error(`Meta Graph API call timed out after ${timeoutMs}ms`);
    }
    throw err;
  }
}

/**
 * Validates and inspects an access token using Meta's graph.facebook.com/debug_token endpoint.
 */
export async function debugToken(
  inputToken: string,
  appId?: string,
  appSecret?: string
): Promise<MetaDebugTokenResponse> {
  const currentAppId = appId || getMetaAppId();
  const currentAppSecret = appSecret || getMetaAppSecret();

  const appAccessToken =
    currentAppId && currentAppSecret
      ? `${currentAppId}|${currentAppSecret}`
      : inputToken;

  return graphFetch<MetaDebugTokenResponse>(
    `/debug_token?input_token=${encodeURIComponent(inputToken)}&access_token=${encodeURIComponent(appAccessToken)}`,
    {},
    { baseUrl: "https://graph.facebook.com" }
  );
}

export class AccountDiscoveryError extends Error {
  facebookPageIds: string[];
  suggestedInstagramIds: string[];

  constructor(
    message: string,
    options: { facebookPageIds?: string[]; suggestedInstagramIds?: string[] } = {}
  ) {
    super(message);
    this.name = "AccountDiscoveryError";
    this.facebookPageIds = options.facebookPageIds || [];
    this.suggestedInstagramIds = options.suggestedInstagramIds || [];
  }
}

/**
 * Fetches connected Instagram Professional accounts associated with an Instagram Login or Facebook Login token.
 * Strictly separates Instagram Professional Account IDs from Facebook Page IDs.
 */
export async function fetchInstagramAccounts(
  accessToken: string,
  options: { provider?: MetaLoginProvider } = {}
): Promise<InstagramAccountInfo[]> {
  const provider = options.provider || detectTokenProvider(accessToken);

  try {
    if (provider !== "facebook") {
      let profile: {
        id: string;
        user_id?: string;
        username: string;
        name?: string;
        account_type?: string;
        profile_picture_url?: string;
      };

      try {
        profile = await graphFetch(
          "/me?fields=id,user_id,username,account_type,profile_picture_url",
          { headers: { Authorization: `Bearer ${accessToken}` } },
          { provider: "instagram" }
        );
      } catch (err) {
        const classified = classifyMetaError(err);
        // Only fall back to minimal fields if an optional profile field isn't supported on this token/version
        if (classified.category === "INVALID_RESOURCE_OR_USER" || classified.rawCode === 100) {
          profile = await graphFetch(
            "/me?fields=id,user_id,username",
            { headers: { Authorization: `Bearer ${accessToken}` } },
            { provider: "instagram" }
          );
        } else {
          throw err;
        }
      }

      if (!profile.username || !(profile.user_id || profile.id)) {
        throw new Error("Token did not resolve to an Instagram professional account");
      }

      if (profile.account_type && profile.account_type.toUpperCase() === "PERSONAL") {
        throw new Error(
          "Connected Instagram account is a Personal account. Switch to a Business or Creator (Professional) account in Instagram settings."
        );
      }

      return [
        {
          id: String(profile.user_id || profile.id),
          appScopedId: String(profile.id),
          username: profile.username,
          name: profile.name || profile.username,
          profile_picture_url: profile.profile_picture_url,
          account_type: profile.account_type || "BUSINESS",
          provider: "instagram",
        },
      ];
    }

    const accounts: InstagramAccountInfo[] = [];
    const seenIgIds = new Set<string>();
    const facebookPageIds: string[] = [];

    // 1. Check if the token directly represents a Facebook Page with a linked IG Business Account
    try {
      const directMe = await graphFetch<{
        id: string;
        name?: string;
        username?: string;
        instagram_business_account?: {
          id: string;
          username: string;
          name?: string;
          profile_picture_url?: string;
        };
      }>(
        "/me?fields=id,name,username,instagram_business_account{id,username,name,profile_picture_url}",
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { provider: "facebook" }
      );

      if (directMe.instagram_business_account?.id) {
        facebookPageIds.push(String(directMe.id));
        const igAccount = directMe.instagram_business_account;
        seenIgIds.add(String(igAccount.id));
        accounts.push({
          id: String(igAccount.id),
          username: igAccount.username,
          name: igAccount.name || directMe.name || igAccount.username,
          profile_picture_url: igAccount.profile_picture_url,
          account_type: "BUSINESS",
          provider: "facebook",
          facebookPageId: String(directMe.id),
        });
      }
    } catch {
      // /me may not expose instagram_business_account for a User token; continue to /me/accounts
    }

    // 2. Fetch Facebook Pages linked to Instagram Business/Creator accounts
    try {
      const pagesResponse = await graphFetch<{
        data: Array<{
          id: string;
          name: string;
          access_token?: string;
          instagram_business_account?: {
            id: string;
            username: string;
            name?: string;
            profile_picture_url?: string;
          };
        }>;
      }>(
        "/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}",
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { provider: "facebook" }
      );

      for (const page of pagesResponse.data || []) {
        facebookPageIds.push(String(page.id));
        if (page.instagram_business_account?.id && !seenIgIds.has(String(page.instagram_business_account.id))) {
          seenIgIds.add(String(page.instagram_business_account.id));
          accounts.push({
            id: String(page.instagram_business_account.id),
            username: page.instagram_business_account.username,
            name: page.instagram_business_account.name || page.name,
            profile_picture_url: page.instagram_business_account.profile_picture_url,
            account_type: "BUSINESS",
            provider: "facebook",
            facebookPageId: String(page.id),
            pageAccessToken: page.access_token,
          });
        }
      }
    } catch (pagesErr) {
      // If we already resolved an IG Business account via Page /me, return it; otherwise surface error
      if (accounts.length === 0) {
        throw pagesErr;
      }
    }

    if (accounts.length === 0) {
      throw new AccountDiscoveryError(
        "No linked Instagram Professional (Business or Creator) account was found for this token. Ensure your Instagram account is linked to a Facebook Page with pages_show_list permission, or connect via Instagram Login.",
        { facebookPageIds }
      );
    }

    return accounts;
  } catch (error) {
    if (error instanceof AccountDiscoveryError) {
      throw error;
    }
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}

/**
 * Validates granted Meta permissions and token expiration for a connected account.
 * Never assumes scopes are valid without querying Meta.
 */
export async function validateAccountPermissions(
  accessToken: string,
  igUserId: string,
  options: { provider?: MetaLoginProvider } = {}
): Promise<PermissionValidationResult> {
  const provider = options.provider || detectTokenProvider(accessToken);
  const required = getRequiredScopes(provider);
  let expiresAt: Date | null = null;
  let grantedScopes: string[] = [];
  let verifiedVia: PermissionValidationResult["verifiedVia"] = "unverified";

  // 1. Inspect token metadata via debug_token when app credentials are available
  const appId = getMetaAppId();
  const appSecret = getMetaAppSecret();
  if (appId && appSecret) {
    try {
      const debug = await debugToken(accessToken, appId, appSecret);
      if (debug?.data) {
        if (!debug.data.is_valid) {
          return {
            valid: false,
            provider,
            grantedScopes: [],
            missingScopes: required,
            verifiedVia: "debug_token",
            error: "Meta reports this access token is invalid or revoked.",
          };
        }

        if (debug.data.expires_at && debug.data.expires_at > 0) {
          expiresAt = new Date(debug.data.expires_at * 1000);
          if (expiresAt.getTime() <= Date.now()) {
            return {
              valid: false,
              provider,
              grantedScopes: debug.data.scopes || [],
              missingScopes: required,
              verifiedVia: "debug_token",
              expiresAt,
              error: "Meta access token has expired.",
            };
          }
        }

        if (Array.isArray(debug.data.scopes) && debug.data.scopes.length > 0) {
          grantedScopes = debug.data.scopes;
          verifiedVia = "debug_token";
        }
      }
    } catch {
      // Instagram Login IGAA tokens may not be inspectable via graph.facebook.com/debug_token; continue to provider checks
    }
  }

  // 2. For Facebook Login tokens, query /me/permissions when scopes aren't already resolved
  if (provider === "facebook" && grantedScopes.length === 0) {
    try {
      const perms = await graphFetch<{
        data: Array<{ permission: string; status: string }>;
      }>(
        "/me/permissions",
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { provider: "facebook" }
      );
      if (Array.isArray(perms?.data)) {
        grantedScopes = perms.data
          .filter((p) => p.status === "granted")
          .map((p) => p.permission);
        verifiedVia = "me_permissions";
      }
    } catch {
      // Page Access Tokens don't support /me/permissions; fall back to capability probes below
    }
  }

  // 3. If explicit scopes were obtained from Meta, verify required scopes directly
  if (grantedScopes.length > 0) {
    const missing: string[] = [];
    if (!hasBasicPermission(grantedScopes)) {
      missing.push(provider === "facebook" ? "instagram_basic" : "instagram_business_basic");
    }
    if (!hasCommentsPermission(grantedScopes)) {
      missing.push(provider === "facebook" ? "instagram_manage_comments" : "instagram_business_manage_comments");
    }
    if (!hasMessagingPermission(grantedScopes)) {
      missing.push(provider === "facebook" ? "instagram_manage_messages" : "instagram_business_manage_messages");
    }
    if (provider === "facebook" && !grantedScopes.includes("pages_show_list")) {
      missing.push("pages_show_list");
    }

    return {
      valid: missing.length === 0,
      provider,
      grantedScopes,
      missingScopes: missing,
      verifiedVia,
      expiresAt,
      error:
        missing.length > 0
          ? `Missing required Meta permissions: ${missing.join(", ")}`
          : undefined,
    };
  }

  // 4. Capability probes (essential for Instagram Login IGAA tokens where debug_token is unavailable)
  const probedScopes = new Set<string>();
  const missingScopes: string[] = [];

  try {
    await graphFetch(
      "/me?fields=id,user_id,username",
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { provider }
    );
    probedScopes.add(provider === "facebook" ? "instagram_basic" : "instagram_business_basic");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") {
      return {
        valid: false,
        provider,
        grantedScopes: [],
        missingScopes: required,
        verifiedVia: "capability_probes",
        expiresAt,
        error: `${classified.title}: ${classified.description}`,
      };
    }
    missingScopes.push(provider === "facebook" ? "instagram_basic" : "instagram_business_basic");
  }

  // Probe messaging capability (works even when 0 conversations exist)
  try {
    const convEndpoint =
      provider === "instagram"
        ? "/me/conversations?platform=instagram&limit=1"
        : `/${encodeURIComponent(igUserId)}/conversations?platform=instagram&limit=1`;
    await graphFetch(
      convEndpoint,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { provider }
    );
    probedScopes.add(provider === "facebook" ? "instagram_manage_messages" : "instagram_business_manage_messages");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") {
      return {
        valid: false,
        provider,
        grantedScopes: Array.from(probedScopes),
        missingScopes: required,
        verifiedVia: "capability_probes",
        expiresAt,
        error: `${classified.title}: ${classified.description}`,
      };
    }
    if (classified.category === "MISSING_PERMISSIONS") {
      missingScopes.push(provider === "facebook" ? "instagram_manage_messages" : "instagram_business_manage_messages");
    }
  }

  // Probe media/comments capability
  try {
    const mediaRes = await graphFetch<{ data?: Array<{ id: string }> }>(
      `/${encodeURIComponent(igUserId)}/media?fields=id&limit=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { provider }
    );
    const firstMediaId = mediaRes?.data?.[0]?.id;
    if (firstMediaId) {
      await graphFetch(
        `/${encodeURIComponent(firstMediaId)}/comments?fields=id&limit=1`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { provider }
      );
    }
    probedScopes.add(provider === "facebook" ? "instagram_manage_comments" : "instagram_business_manage_comments");
  } catch (err) {
    const classified = classifyMetaError(err);
    if (classified.category === "MISSING_PERMISSIONS") {
      missingScopes.push(provider === "facebook" ? "instagram_manage_comments" : "instagram_business_manage_comments");
    }
  }

  return {
    valid: missingScopes.length === 0,
    provider,
    grantedScopes: Array.from(probedScopes),
    missingScopes,
    verifiedVia: "capability_probes",
    expiresAt,
    error:
      missingScopes.length > 0
        ? `Missing required Meta permissions: ${missingScopes.join(", ")}. Regenerate your token with these permissions enabled.`
        : undefined,
  };
}

/**
 * Subscribes an Instagram Professional Account (or linked Facebook Page) to webhook notifications.
 */
export async function subscribeAccountWebhooks(
  igUserId: string,
  accessToken: string,
  options: { provider?: MetaLoginProvider; facebookPageId?: string } = {}
): Promise<{ subscribed: boolean; fields: string[]; details?: string }> {
  const provider = options.provider || detectTokenProvider(accessToken);

  try {
    if (provider === "instagram") {
      const fields = ["comments", "messages"];
      await graphFetch<{ success?: boolean }>(
        `/${encodeURIComponent(igUserId)}/subscribed_apps?subscribed_fields=${fields.join(",")}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        { provider: "instagram" }
      );
      return { subscribed: true, fields };
    }

    if (options.facebookPageId) {
      const fields = ["feed", "messages"];
      await graphFetch<{ success?: boolean }>(
        `/${encodeURIComponent(options.facebookPageId)}/subscribed_apps?subscribed_fields=${fields.join(",")}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        { provider: "facebook" }
      );
      return { subscribed: true, fields };
    }

    return {
      subscribed: false,
      fields: [],
      details: "Facebook Page ID unavailable for automatic subscribed_apps call; verify subscription in Meta App Dashboard.",
    };
  } catch (err) {
    const classified = classifyMetaError(err);
    return {
      subscribed: false,
      fields: [],
      details: `${classified.title}: ${classified.description}`,
    };
  }
}

export async function unsubscribeAccountWebhooks(
  igUserId: string,
  accessToken: string,
  options: { provider?: MetaLoginProvider } = {}
): Promise<boolean> {
  const provider = options.provider || detectTokenProvider(accessToken);
  if (provider !== "instagram") {
    return false;
  }
  try {
    await graphFetch<{ success?: boolean }>(
      `/${encodeURIComponent(igUserId)}/subscribed_apps`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      { provider: "instagram" }
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Refreshes a long-lived Instagram User Access Token (Instagram Login flow).
 * Meta Rule: Token must be at least 24 hours old and not yet expired.
 */
export async function refreshLongLivedToken(
  accessToken: string,
  options: { provider?: MetaLoginProvider } = {}
): Promise<{ accessToken: string; expiresIn?: number; expiresAt: Date | null }> {
  const provider = options.provider || detectTokenProvider(accessToken);

  if (provider === "facebook") {
    throw new Error(
      "Facebook Login Page tokens cannot be refreshed with ig_refresh_token. Reconnect via Official Meta OAuth to obtain a fresh token."
    );
  }

  try {
    const data = await graphFetch<MetaOAuthResponse>(
      `/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(accessToken)}`,
      { method: "GET" },
      { baseUrl: "https://graph.instagram.com", versioned: false }
    );

    if (!data?.access_token) {
      throw new Error("Meta refresh endpoint did not return a refreshed access token");
    }

    const expiresAt = data.expires_in
      ? new Date(Date.now() + data.expires_in * 1000)
      : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);

    return {
      accessToken: data.access_token,
      expiresIn: data.expires_in,
      expiresAt,
    };
  } catch (err) {
    const classified = classifyMetaError(err);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}

/**
 * Builds the Option A Official Meta OAuth authorization URL.
 */
export function buildMetaOAuthAuthorizeUrl(options: {
  provider: MetaLoginProvider;
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const { provider, appId, redirectUri, state } = options;
  const scopes = getRequiredScopes(provider).join(",");

  if (provider === "facebook") {
    const version = getMetaApiVersion();
    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes,
      state,
    });
    return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
  }

  const params = new URLSearchParams({
    enable_fb_login: "0",
    force_authentication: "1",
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes,
    state,
  });
  return `https://www.instagram.com/oauth/authorize?${params.toString()}`;
}

/**
 * Exchanges an OAuth authorization code for a long-lived access token.
 */
export async function exchangeOAuthCodeForLongLivedToken(options: {
  provider: MetaLoginProvider;
  code: string;
  appId: string;
  appSecret: string;
  redirectUri: string;
}): Promise<{ accessToken: string; expiresAt: Date | null }> {
  const { provider, appId, appSecret, redirectUri } = options;
  const cleanCode = options.code.replace(/#_$/, "").trim();

  if (provider === "instagram") {
    const form = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code: cleanCode,
    });

    const shortRes = await fetch("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const shortData = (await shortRes.json()) as MetaOAuthResponse & Partial<MetaApiErrorResponse>;
    if (!shortRes.ok || !shortData.access_token) {
      const classified = classifyMetaError(shortData);
      throw new Error(`${classified.title}: ${classified.description}`);
    }

    // Exchange short-lived (1h) token for 60-day long-lived token
    try {
      const longData = await graphFetch<MetaOAuthResponse>(
        `/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(appSecret)}&access_token=${encodeURIComponent(shortData.access_token)}`,
        { method: "GET" },
        { baseUrl: "https://graph.instagram.com", versioned: false }
      );
      if (longData?.access_token) {
        return {
          accessToken: longData.access_token,
          expiresAt: longData.expires_in
            ? new Date(Date.now() + longData.expires_in * 1000)
            : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
        };
      }
    } catch {
      // Fallback to short-lived token if long-lived exchange isn't applicable
    }

    return {
      accessToken: shortData.access_token,
      expiresAt: shortData.expires_in
        ? new Date(Date.now() + shortData.expires_in * 1000)
        : new Date(Date.now() + 3600 * 1000),
    };
  }

  // Facebook Login OAuth exchange
  const version = getMetaApiVersion();
  const shortUrl = `https://graph.facebook.com/${version}/oauth/access_token?` +
    new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      client_secret: appSecret,
      code: cleanCode,
    }).toString();

  const shortData = await graphFetch<MetaOAuthResponse>(shortUrl, { method: "GET" });
  if (!shortData?.access_token) {
    throw new Error("Facebook OAuth did not return an access token");
  }

  try {
    const longUrl = `https://graph.facebook.com/${version}/oauth/access_token?` +
      new URLSearchParams({
        grant_type: "fb_exchange_token",
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortData.access_token,
      }).toString();
    const longData = await graphFetch<MetaOAuthResponse>(longUrl, { method: "GET" });
    if (longData?.access_token) {
      return {
        accessToken: longData.access_token,
        expiresAt: longData.expires_in
          ? new Date(Date.now() + longData.expires_in * 1000)
          : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
      };
    }
  } catch {
    // Fallback to short-lived token
  }

  return {
    accessToken: shortData.access_token,
    expiresAt: shortData.expires_in
      ? new Date(Date.now() + shortData.expires_in * 1000)
      : null,
  };
}

/**
 * Sends an official Private Reply to an Instagram comment.
 * Meta Rule: Allowed strictly within 7 days of comment creation, exactly 1 reply per comment.
 */
export async function sendPrivateReply(
  igUserId: string,
  commentId: string,
  text: string,
  accessToken: string
): Promise<MetaSendMessageResponse> {
  if (!igUserId || !commentId || !text || !accessToken) {
    throw new Error("Missing required parameters for private reply");
  }

  const provider = detectTokenProvider(accessToken);
  const payload: MetaPrivateReplyRequest = {
    recipient: {
      comment_id: commentId,
    },
    message: {
      text,
    },
  };

  try {
    return await graphFetch<MetaSendMessageResponse>(
      `/${encodeURIComponent(igUserId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(payload),
      },
      { provider }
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
 * Sends a Direct Message to a customer's Instagram Scoped ID (IGSID).
 * Meta Rule: Allowed strictly within standard 24-hour interaction window.
 */
export async function sendDirectMessage(
  igUserId: string,
  recipientId: string,
  text: string,
  accessToken: string
): Promise<MetaSendMessageResponse> {
  if (!igUserId || !recipientId || !text || !accessToken) {
    throw new Error("Missing required parameters for direct message");
  }

  const provider = detectTokenProvider(accessToken);
  const payload: MetaDirectMessageRequest = {
    recipient: {
      id: recipientId,
    },
    message: {
      text,
    },
  };

  try {
    return await graphFetch<MetaSendMessageResponse>(
      `/${encodeURIComponent(igUserId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(payload),
      },
      { provider }
    );
  } catch (error) {
    const classified = classifyMetaError(error);
    throw {
      ...classified,
      originalError: error,
    };
  }
}

/** Public acknowledgement, called only after a successful private reply. */
export async function sendCommentReply(
  commentId: string,
  message: string,
  accessToken: string
): Promise<{ id: string }> {
  if (!commentId || !message || !accessToken) {
    throw new Error("Missing public reply parameters");
  }
  const provider = detectTokenProvider(accessToken);
  try {
    return await graphFetch<{ id: string }>(
      `/${encodeURIComponent(commentId)}/replies`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ message }),
      },
      { provider }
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
 * Fetches Posts and Reels belonging to the connected Instagram Professional account.
 */
export async function fetchInstagramMedia(
  igUserId: string,
  accessToken: string,
  options: { after?: string; limit?: number } = {}
): Promise<{ media: InstagramMediaItem[]; nextCursor: string | null }> {
  if (!igUserId || !accessToken) {
    throw new Error("Instagram Account ID and access token are required to load media");
  }

  const provider = detectTokenProvider(accessToken);
  const limit = Math.min(Math.max(options.limit || 24, 1), 50);
  const params = new URLSearchParams({
    fields:
      "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count",
    limit: String(limit),
  });
  if (options.after) {
    params.set("after", options.after);
  }

  try {
    const res = await graphFetch<{
      data?: InstagramMediaItem[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(
      `/${encodeURIComponent(igUserId)}/media?${params.toString()}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      { provider }
    );

    return {
      media: Array.isArray(res?.data) ? res.data : [],
      nextCursor: res?.paging?.next ? res?.paging?.cursors?.after || null : null,
    };
  } catch (error) {
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}

/**
 * Fetches recent comments on a specific Instagram Post or Reel.
 */
export async function fetchMediaComments(
  mediaId: string,
  accessToken: string,
  options: { limit?: number } = {}
): Promise<InstagramCommentItem[]> {
  if (!mediaId || !accessToken) {
    throw new Error("Media ID and access token are required to load comments");
  }

  const provider = detectTokenProvider(accessToken);
  const limit = Math.min(Math.max(options.limit || 20, 1), 50);

  try {
    const res = await graphFetch<{
      data?: Array<{
        id: string;
        text?: string;
        username?: string;
        timestamp?: string;
        from?: { id?: string; username?: string };
      }>;
    }>(
      `/${encodeURIComponent(mediaId)}/comments?fields=id,text,username,timestamp,from&limit=${limit}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      { provider }
    );

    return (res?.data || [])
      .filter((c) => Boolean(c.id && c.text))
      .map((c) => ({
        id: String(c.id),
        text: String(c.text || ""),
        username: c.username || c.from?.username || "instagram_user",
        fromId: c.from?.id ? String(c.from.id) : undefined,
        timestamp: c.timestamp,
      }));
  } catch (error) {
    const classified = classifyMetaError(error);
    throw new Error(`${classified.title}: ${classified.description}`);
  }
}
