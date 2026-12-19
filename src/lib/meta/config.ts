export type MetaLoginProvider = "instagram" | "facebook";

const PLACEHOLDER_VALUES = new Set([
  "",
  "your_meta_app_id",
  "your_meta_app_secret",
  "your_verify_token",
]);

export const SIMULATED_DEMO_IG_USER_ID = "17841400012345678";
export const SEED_WEBHOOK_EVENT_ID = "evt_comm_seed_101";

function readNonPlaceholderEnv(key: string): string | null {
  const raw = process.env[key]?.trim();
  if (!raw || PLACEHOLDER_VALUES.has(raw)) {
    return null;
  }
  return raw;
}

export function getWebhookVerifyToken(): string | null {
  return readNonPlaceholderEnv("META_VERIFY_TOKEN");
}

export function isWebhookVerifyTokenConfigured(): boolean {
  return Boolean(getWebhookVerifyToken());
}

export function getMetaAppId(): string | null {
  return readNonPlaceholderEnv("META_APP_ID");
}

export function getMetaAppSecret(): string | null {
  return readNonPlaceholderEnv("META_APP_SECRET");
}

export function isAppSecretConfigured(): boolean {
  return Boolean(getMetaAppSecret());
}

export function getMetaApiVersion(): string {
  return readNonPlaceholderEnv("META_API_VERSION") || "v21.0";
}

export function getMetaLoginProvider(): MetaLoginProvider {
  return process.env.META_LOGIN_PROVIDER?.trim().toLowerCase() === "facebook"
    ? "facebook"
    : "instagram";
}

/**
 * Infers the Graph API provider from the token prefix when unambiguous:
 * - IG* tokens come from Instagram API with Instagram Login (graph.instagram.com)
 * - EAA* tokens come from Facebook Login / Graph API (graph.facebook.com)
 * Falls back to configured META_LOGIN_PROVIDER otherwise.
 */
export function detectTokenProvider(accessToken?: string | null): MetaLoginProvider {
  const trimmed = accessToken?.trim();
  if (trimmed) {
    if (trimmed.startsWith("IG")) {
      return "instagram";
    }
    if (trimmed.startsWith("EAA")) {
      return "facebook";
    }
  }
  return getMetaLoginProvider();
}

export function getGraphBaseUrl(provider: MetaLoginProvider = getMetaLoginProvider()): string {
  return provider === "facebook"
    ? "https://graph.facebook.com"
    : "https://graph.instagram.com";
}

export function isLiveMetaEnabled(): boolean {
  return process.env.ENABLE_LIVE_META?.trim().toLowerCase() === "true";
}

export function getAppBaseUrl(requestOrigin?: string): string {
  if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
    return requestOrigin.replace(/\/+$/, "");
  }
  const configured = readNonPlaceholderEnv("NEXT_PUBLIC_APP_URL");
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, "");
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL.replace(/\/+$/, "")}`;
  }
  return "http://localhost:3000";
}

export function getMetaRedirectUri(requestOrigin?: string): string {
  return (
    readNonPlaceholderEnv("META_REDIRECT_URI") ||
    `${getAppBaseUrl(requestOrigin)}/api/meta/connect`
  );
}

export function getRequiredScopes(provider: MetaLoginProvider): string[] {
  if (provider === "facebook") {
    return [
      "instagram_basic",
      "instagram_manage_comments",
      "instagram_manage_messages",
      "pages_show_list",
    ];
  }
  return [
    "instagram_business_basic",
    "instagram_business_manage_comments",
    "instagram_business_manage_messages",
  ];
}

export function hasBasicPermission(scopes: string[]): boolean {
  return (
    scopes.includes("instagram_business_basic") ||
    scopes.includes("instagram_basic")
  );
}

export function hasCommentsPermission(scopes: string[]): boolean {
  return (
    scopes.includes("instagram_business_manage_comments") ||
    scopes.includes("instagram_manage_comments")
  );
}

export function hasMessagingPermission(scopes: string[]): boolean {
  return (
    scopes.includes("instagram_business_manage_messages") ||
    scopes.includes("instagram_manage_messages")
  );
}

export function isMockOrDemoIdentifier(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed === SIMULATED_DEMO_IG_USER_ID) return true;
  if (trimmed === "post_unknown" || trimmed === "ig_user_unknown") return true;
  if (/^(post|comment|evt)_(demo|sample|mock|test|seed)/i.test(trimmed)) return true;
  if (/(^|_)(demo|mock|sample|placeholder)(_|$)/i.test(trimmed)) return true;
  return false;
}

export function isValidMetaResourceId(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  if (isMockOrDemoIdentifier(trimmed)) return false;
  return /^\d{5,30}$/.test(trimmed);
}
