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

function classifyTokenFormat(token: string): { tokenLength: number; tokenFormat: "EAA" | "IG" | "OTHER" } {
  const t = token.trim();
  return {
    tokenLength: t.length,
    tokenFormat: t.startsWith("EAA") ? "EAA" : t.startsWith("IG") ? "IG" : "OTHER",
  };
}

async function fetchMeNodeMetadata(cleanToken: string): Promise<{
  id?: string;
  name?: string;
  category?: string;
  username?: string;
  accountType?: string;
  nodeType?: string;
  pictureUrl?: string;
}> {
  // Query metadata.type so User, Page, Application, and IGUser nodes are distinguishable reliably
  try {
    const withMeta = await facebookGraphFetch<{
      id?: string;
      name?: string;
      category?: string;
      picture?: { data?: { url?: string } };
      metadata?: { type?: string };
    }>("/me?metadata=1&fields=id,name,category,picture{url}", {
      headers: { Authorization: `Bearer ${cleanToken}` },
    });
    return {
      id: withMeta?.id ? String(withMeta.id) : undefined,
      name: withMeta?.name,
      category: withMeta?.category,
      pictureUrl: withMeta?.picture?.data?.url,
      nodeType: withMeta?.metadata?.type?.toLowerCase(),
    };
  } catch (metaErr) {
    const metaClassified = classifyMetaError(metaErr);
    if (
      metaClassified.category === "INVALID_TOKEN" ||
      metaClassified.category === "EXPIRED_TOKEN"
    ) {
      throw metaErr;
    }

    // Retry minimal metadata=1 without optional category/picture fields (works on Messenger-only Page tokens)
    try {
      const minimalMeta = await facebookGraphFetch<{
        id?: string;
        name?: string;
        metadata?: { type?: string };
      }>("/me?metadata=1&fields=id,name", {
        headers: { Authorization: `Bearer ${cleanToken}` },
      });
      return {
        id: minimalMeta?.id ? String(minimalMeta.id) : undefined,
        name: minimalMeta?.name,
        nodeType: minimalMeta?.metadata?.type?.toLowerCase(),
      };
    } catch {
      // Minimal fallback without metadata=1 (e.g. legacy mocks or restricted nodes)
      try {
        const minimal = await facebookGraphFetch<{
          id?: string;
          name?: string;
          username?: string;
          account_type?: string;
          category?: string;
          metadata?: { type?: string };
        }>("/me?fields=id,name", {
          headers: { Authorization: `Bearer ${cleanToken}` },
        });
        return {
          id: minimal?.id ? String(minimal.id) : undefined,
          name: minimal?.name,
          username: minimal?.username,
          accountType: minimal?.account_type,
          category: minimal?.category,
          nodeType: minimal?.metadata?.type?.toLowerCase(),
        };
      } catch {
        return {};
      }
    }
  }
}

/**
 * Discovers Facebook Pages accessible by a User Access Token (graph.facebook.com/me/accounts)
 * or a direct Page Access Token (/me).
 * Strictly distinguishes Facebook Page IDs from App IDs, Facebook User IDs, and Instagram Professional IDs.
 */
export async function discoverFacebookPages(
  accessToken: string,
  options: { requestedPageId?: string } = {}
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

  const baseUrl = getFacebookGraphBaseUrl();
  const apiVersion = getFacebookGraphApiVersion();
  const appId = getFacebookAppId();
  const appSecret = getFacebookAppSecret();
  const hasExplicitFbApp = Boolean(process.env.FACEBOOK_APP_ID?.trim());

  let detectedType: "PAGE" | "USER" | "UNKNOWN" = "UNKNOWN";
  let expiresAt: Date | null = null;
  let debugProfileId: string | undefined;
  let granularTargetPageIds: string[] = [];

  console.info("[FB Discovery] Starting Facebook Page discovery", {
    graphBaseUrl: baseUrl,
    apiVersion,
    ...classifyTokenFormat(cleanToken),
    hasAppCredentials: Boolean(appId && appSecret),
    hasExplicitFacebookAppId: hasExplicitFbApp,
    hasRequestedPageId: Boolean(options.requestedPageId?.trim()),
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
        const rawType = String(debug.data.type || "").toUpperCase();
        if (rawType === "PAGE") detectedType = "PAGE";
        else if (rawType === "USER") detectedType = "USER";

        const rawDebug = debug.data as unknown as {
          profile_id?: string | number;
          granular_scopes?: Array<{ scope?: string; target_ids?: Array<string | number> }>;
        };
        if (rawDebug.profile_id) {
          debugProfileId = String(rawDebug.profile_id);
        }
        if (Array.isArray(rawDebug.granular_scopes)) {
          const ids = new Set<string>();
          for (const gs of rawDebug.granular_scopes) {
            for (const tid of gs.target_ids || []) {
              ids.add(String(tid));
            }
          }
          granularTargetPageIds = Array.from(ids);
        }

        console.info("[FB Discovery] debug_token resolved", {
          detectedType,
          hasProfileId: Boolean(debugProfileId),
          scopesCount: Array.isArray(debug.data.scopes) ? debug.data.scopes.length : 0,
          granularTargetsCount: granularTargetPageIds.length,
        });
      }
    } catch (err) {
      if (err instanceof FacebookPageDiscoveryError) throw err;
      const classified = classifyMetaError(err);
      console.warn("[FB Discovery] debug_token unavailable or app mismatch; continuing with /me probe", {
        category: classified.category,
        rawCode: classified.rawCode,
        hasExplicitFacebookAppId: hasExplicitFbApp,
      });
    }
  }

  // If debug_token did not conclusively determine PAGE vs USER, probe /me?metadata=1
  // BEFORE calling /me/accounts so direct Page tokens never trigger (#100) on accounts.
  let meMeta: Awaited<ReturnType<typeof fetchMeNodeMetadata>> | null = null;
  if (detectedType === "UNKNOWN") {
    meMeta = await fetchMeNodeMetadata(cleanToken);
    console.info("[FB Discovery] /me node inspection", {
      nodeType: meMeta.nodeType || "unknown",
      hasId: Boolean(meMeta.id),
      hasCategory: meMeta.category !== undefined,
    });

    if (meMeta.nodeType === "ig_user" || meMeta.username || meMeta.accountType) {
      throw new FacebookPageDiscoveryError(
        "This token resolves to an Instagram account node, not a Facebook User or Page. Connect Instagram accounts under Integrations > Instagram Accounts."
      );
    }
    if (meMeta.nodeType === "application" || (appId && meMeta.id === appId)) {
      throw new FacebookPageDiscoveryError(
        `Identifier conflict: ${meMeta.id || appId} is a Meta Application node, not a Facebook Page or User.`
      );
    }
    if (meMeta.nodeType === "page" || meMeta.category !== undefined) {
      detectedType = "PAGE";
    } else if (meMeta.nodeType === "user") {
      detectedType = "USER";
    }
  }

  // Direct Page Access Token flow (skip /me/accounts completely)
  if (detectedType === "PAGE") {
    let mePage: {
      id: string;
      name: string;
      category?: string;
      picture?: { data?: { url?: string } };
    } | null = null;

    if (meMeta?.id && meMeta?.name) {
      mePage = {
        id: meMeta.id,
        name: meMeta.name,
        category: meMeta.category,
        picture: meMeta.pictureUrl ? { data: { url: meMeta.pictureUrl } } : undefined,
      };
    } else {
      try {
        mePage = await facebookGraphFetch(
          "/me?fields=id,name,category,picture{url}",
          { headers: { Authorization: `Bearer ${cleanToken}` } }
        );
      } catch {
        mePage = await facebookGraphFetch(
          "/me?fields=id,name",
          { headers: { Authorization: `Bearer ${cleanToken}` } }
        );
      }
    }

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

  // Facebook User Access Token flow: query /me/accounts on graph.facebook.com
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
      // Only retry minimal /me/accounts if an optional nested field (e.g. tasks/picture) failed,
      // not when the `accounts` edge itself does not exist on the node.
      if (richMsg && !/\(accounts\)/i.test(richMsg) && /nonexisting field|nonexistent field/i.test(richMsg)) {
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

    if (pages.length > 0) {
      console.info("[FB Discovery] /me/accounts returned Pages", { pageCount: pages.length });
      return {
        tokenType: "USER",
        expiresAt,
        pages,
      };
    }

    // Empty /me/accounts list: attempt direct Page lookup if requestedPageId or granular target ID is known
    const directCandidateId = options.requestedPageId?.trim() || granularTargetPageIds[0];
    if (directCandidateId && !(appId && directCandidateId === appId)) {
      try {
        const directPage = await facebookGraphFetch<{
          id?: string;
          name?: string;
          access_token?: string;
          category?: string;
          picture?: { data?: { url?: string } };
        }>(`/${encodeURIComponent(directCandidateId)}?fields=id,name,access_token,category,picture{url}`, {
          headers: { Authorization: `Bearer ${cleanToken}` },
        });
        if (directPage?.id && directPage?.name && directPage?.access_token) {
          console.info("[FB Discovery] Resolved Page via direct target lookup", {
            pageId: directPage.id,
          });
          return {
            tokenType: "USER",
            expiresAt,
            pages: [
              {
                id: String(directPage.id),
                name: directPage.name,
                category: directPage.category,
                pictureUrl: directPage.picture?.data?.url,
                accessToken: directPage.access_token,
              },
            ],
          };
        }
      } catch {
        // Continue to actionable error below
      }
    }

    throw new FacebookPageDiscoveryError(
      "No Facebook Pages were returned from /me/accounts. Ensure your Facebook account is an Admin of the Page (e.g. roadfacing.com), grant pages_show_list, and select the Page during Facebook OAuth."
    );
  } catch (accountsErr) {
    if (accountsErr instanceof FacebookPageDiscoveryError) {
      throw accountsErr;
    }

    const classified = classifyMetaError(accountsErr);
    const metaRawMsg =
      typeof accountsErr === "object" &&
      accountsErr !== null &&
      "error" in accountsErr &&
      (accountsErr as { error?: { message?: string } }).error?.message
        ? String((accountsErr as { error?: { message?: string } }).error?.message)
        : classified.description;

    console.warn("[FB Discovery] /me/accounts failed", {
      category: classified.category,
      rawCode: classified.rawCode,
      detectedType,
      meNodeType: meMeta?.nodeType || "unknown",
      meIdMatchesRequestedPage: Boolean(
        options.requestedPageId?.trim() && meMeta?.id === options.requestedPageId.trim()
      ),
    });

    // If /me/accounts failed with (#100) nonexistent field (accounts), verify whether this token
    // is actually a Page token whose optional metadata fields were restricted
    const isMissingAccountsField =
      /\(accounts\)/i.test(metaRawMsg) ||
      /nonexisting field \(accounts\)|nonexistent field \(accounts\)/i.test(metaRawMsg);

    if (isMissingAccountsField) {
      const probe = meMeta || (await fetchMeNodeMetadata(cleanToken));
      if (probe.nodeType === "ig_user" || probe.username || probe.accountType) {
        throw new FacebookPageDiscoveryError(
          "This token belongs to an Instagram account node rather than a Facebook User or Page. Connect it under Integrations > Instagram Accounts, or use Facebook OAuth / a Facebook Page Access Token."
        );
      }
      if (
        probe.id &&
        probe.name &&
        (probe.nodeType === "page" ||
          probe.category !== undefined ||
          (options.requestedPageId?.trim() && probe.id === options.requestedPageId.trim()) ||
          (debugProfileId && probe.id === debugProfileId))
      ) {
        if (appId && probe.id === appId) {
          throw new FacebookPageDiscoveryError(
            `Identifier conflict: ${probe.id} is your Meta App ID, not a Facebook Page ID.`
          );
        }
        return {
          tokenType: "PAGE",
          expiresAt,
          pages: [
            {
              id: String(probe.id),
              name: probe.name,
              category: probe.category,
              pictureUrl: probe.pictureUrl,
              accessToken: cleanToken,
            },
          ],
        };
      }

      throw new FacebookPageDiscoveryError(
        `Facebook Graph API returned (#100) on /me/accounts (resolved node type: ${probe.nodeType || "unknown"}). Verify you pasted a Facebook Page Access Token (for Page ${options.requestedPageId || "ID"}) or authorized via Facebook Login OAuth using your main Meta App ID/Secret (not an Instagram App ID/Token).`
      );
    }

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
    try {
      await facebookGraphFetch(`/${encodeURIComponent(pageId)}?fields=id,name,category`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (richPageErr) {
      const richClass = classifyMetaError(richPageErr);
      if (richClass.category === "EXPIRED_TOKEN" || richClass.category === "INVALID_TOKEN") {
        throw richPageErr;
      }
      await facebookGraphFetch(`/${encodeURIComponent(pageId)}?fields=id,name`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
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
