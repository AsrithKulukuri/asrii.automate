import {
  FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE,
  FACEBOOK_REQUIRED_SCOPES,
} from "./config";
import type { FacebookScopeEvaluation } from "./types";

export interface FacebookScopeMetadata {
  scope: string;
  required: boolean;
  appReviewRequired: boolean;
  accessLevelNote: string;
  purpose: string;
}

export const FACEBOOK_PERMISSION_CATALOG: FacebookScopeMetadata[] = [
  {
    scope: "pages_messaging",
    required: true,
    appReviewRequired: true,
    accessLevelNote: "Standard Access works for App Admins/Developers/Testers; Advanced Access required for live external Messenger users.",
    purpose: "Send Messenger replies, Welcome messages, private replies to comments, and manage thread handover control.",
  },
  {
    scope: "pages_manage_metadata",
    required: true,
    appReviewRequired: true,
    accessLevelNote: "Required to subscribe Pages to webhook notifications (messages, postbacks, deliveries, reads, reactions, feed).",
    purpose: "Subscribe connected Facebook Pages to Meta webhooks and inspect active subscriptions.",
  },
  {
    scope: "pages_show_list",
    required: true,
    appReviewRequired: false,
    accessLevelNote: "Available with Standard Access during login to list administered Facebook Pages via /me/accounts.",
    purpose: "Discover and select administered Facebook Pages (e.g., roadfacing.com) and retrieve Page Access Tokens.",
  },
  {
    scope: "pages_read_engagement",
    required: true,
    appReviewRequired: true,
    accessLevelNote: "Standard Access covers tester/admin Pages; Advanced Access needed for public external Page metadata & comments.",
    purpose: "Read Page posts, comment webhook details, and conversation engagement data.",
  },
  {
    scope: FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE,
    required: false,
    appReviewRequired: true,
    accessLevelNote: "Recommended for Live public comment replies (POST /{comment-id}/comments) on Facebook Page posts.",
    purpose: "Publish automated public replies directly under Facebook Page comments.",
  },
];

export function evaluateFacebookScopes(
  scopesCsvOrArray: string | string[] | null | undefined
): FacebookScopeEvaluation {
  const scopes = Array.isArray(scopesCsvOrArray)
    ? scopesCsvOrArray.map((s) => s.trim()).filter(Boolean)
    : (scopesCsvOrArray || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

  const scopeSet = new Set(scopes);
  const requiredScopes = [...FACEBOOK_REQUIRED_SCOPES];
  const missingPermissions = requiredScopes.filter((s) => !scopeSet.has(s));

  const missingRecommendedCommentPermissions = scopeSet.has(
    FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE
  )
    ? []
    : [FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE];

  return {
    scopes,
    requiredScopes,
    missingPermissions,
    missingRecommendedCommentPermissions,
    hasRequiredPermissions: missingPermissions.length === 0,
    hasCommentReplyPermission:
      scopeSet.has(FACEBOOK_COMMENT_REPLY_RECOMMENDED_SCOPE) ||
      scopeSet.has("pages_read_engagement"),
  };
}
