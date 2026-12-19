import { decryptToken, encryptToken, maskToken } from "@/lib/crypto";
import { validateFacebookPagePermissions } from "./api";
import type { FacebookPermissionValidationResult } from "./types";

export function encryptFacebookPageToken(plainToken: string) {
  return encryptToken(plainToken.trim());
}

export function decryptFacebookPageToken(page: {
  encryptedAccessToken: string;
  iv: string;
  authTag: string;
}): string {
  return decryptToken(page.encryptedAccessToken, page.iv, page.authTag);
}

export function maskFacebookPageToken(token: string): string {
  return maskToken(token);
}

export function getFacebookTokenStatus(tokenExpiresAt: Date | string | null | undefined): {
  tokenStatus: "NEVER_EXPIRES" | "VALID" | "EXPIRING_SOON" | "EXPIRED";
  isExpired: boolean;
} {
  if (!tokenExpiresAt) {
    return { tokenStatus: "NEVER_EXPIRES", isExpired: false };
  }
  const expiresMs =
    tokenExpiresAt instanceof Date
      ? tokenExpiresAt.getTime()
      : new Date(tokenExpiresAt).getTime();

  const now = Date.now();
  if (!Number.isFinite(expiresMs)) {
    return { tokenStatus: "VALID", isExpired: false };
  }
  if (expiresMs <= now) {
    return { tokenStatus: "EXPIRED", isExpired: true };
  }
  if (expiresMs - now < 7 * 24 * 60 * 60 * 1000) {
    return { tokenStatus: "EXPIRING_SOON", isExpired: false };
  }
  return { tokenStatus: "VALID", isExpired: false };
}

/**
 * Inspects stored Facebook Page token validity and permissions against Graph API.
 * Note: Long-lived Facebook Page Access Tokens generated from a long-lived User token
 * typically have expires_at=0 (never expire) unless the user revokes permissions or changes password.
 */
export async function inspectAndVerifyFacebookToken(
  decryptedToken: string,
  pageId: string,
  options: { tokenType?: "PAGE" | "USER" } = {}
): Promise<{
  permCheck: FacebookPermissionValidationResult;
  refreshNote: string;
}> {
  const permCheck = await validateFacebookPagePermissions(decryptedToken, pageId, options);
  const refreshNote =
    permCheck.tokenType === "PAGE" && !permCheck.expiresAt
      ? "Long-lived Facebook Page token verified active (no expiry). Reconnect via Facebook OAuth if password or Page admin role changes."
      : "Facebook Page token permissions & validity verified against Meta Graph API.";

  return {
    permCheck,
    refreshNote,
  };
}
