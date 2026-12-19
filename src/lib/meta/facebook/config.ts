import {
  getAppBaseUrl,
  getMetaApiVersion,
  getMetaAppId,
  getMetaAppSecret,
  isMockOrDemoIdentifier,
  isValidMetaResourceId,
} from "../config";

const FACEBOOK_PLACEHOLDERS = new Set([
  "",
  "your_facebook_app_id",
  "your_facebook_app_secret",
  "your_facebook_verify_token",
  "your_meta_app_id",
  "your_meta_app_secret",
]);

function readNonPlaceholderFacebookEnv(key: string): string | null {
  const raw = process.env[key]?.trim();
  if (!raw || FACEBOOK_PLACEHOLDERS.has(raw)) {
    return null;
  }
  return raw;
}

export const FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID = "263902037430900";

export const FACEBOOK_REQUIRED_SCOPES = [
  "pages_messaging",
  "pages_manage_metadata",
  "pages_show_list",
  "pages_read_engagement",
] as const;

export const FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE = "pages_manage_engagement";

export const FACEBOOK_SUBSCRIBED_FIELDS = [
  "messages",
  "messaging_postbacks",
  "message_deliveries",
  "message_reads",
  "message_reactions",
  "feed",
] as const;

/**
 * Separate verification token specifically for Facebook webhooks.
 * Never falls back to Instagram's META_VERIFY_TOKEN.
 */
export function getFacebookVerifyToken(): string | null {
  return readNonPlaceholderFacebookEnv("FACEBOOK_VERIFY_TOKEN");
}

export function isFacebookVerifyTokenConfigured(): boolean {
  return Boolean(getFacebookVerifyToken());
}

/**
 * Resolves FACEBOOK_APP_ID or falls back to shared META_APP_ID when both live in the same Meta App.
 */
export function getFacebookAppId(): string | null {
  return readNonPlaceholderFacebookEnv("FACEBOOK_APP_ID") || getMetaAppId();
}

/**
 * Resolves FACEBOOK_APP_SECRET or falls back to shared META_APP_SECRET for X-Hub-Signature-256 verification.
 */
export function getFacebookAppSecret(): string | null {
  return readNonPlaceholderFacebookEnv("FACEBOOK_APP_SECRET") || getMetaAppSecret();
}

export function isFacebookAppSecretConfigured(): boolean {
  return Boolean(getFacebookAppSecret());
}

export function getFacebookGraphApiVersion(): string {
  return readNonPlaceholderFacebookEnv("FACEBOOK_GRAPH_API_VERSION") || getMetaApiVersion();
}

export function getFacebookGraphBaseUrl(): string {
  return "https://graph.facebook.com";
}

export function getFacebookRedirectUri(requestOrigin?: string): string {
  return (
    readNonPlaceholderFacebookEnv("FACEBOOK_REDIRECT_URI") ||
    `${getAppBaseUrl(requestOrigin)}/api/meta/facebook/callback`
  );
}

export function isLiveFacebookEnabled(): boolean {
  return process.env.ENABLE_LIVE_FACEBOOK?.trim().toLowerCase() === "true";
}

export function isValidFacebookPageId(value: string | null | undefined): boolean {
  return isValidMetaResourceId(value);
}

export function isValidFacebookResourceId(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  if (isMockOrDemoIdentifier(trimmed)) return false;
  // Facebook Page post/comment IDs are either numeric or "<pageId>_<postId>" / "<postId>_<commentId>"
  return /^\d{5,30}(_\d{5,30})?$/.test(trimmed);
}
