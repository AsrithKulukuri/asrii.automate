// Unified Meta API Error Classification System

export type MetaErrorCategory =
  | "INVALID_TOKEN"
  | "EXPIRED_TOKEN"
  | "MISSING_PERMISSIONS"
  | "INVALID_RESOURCE_OR_USER"
  | "ALREADY_REPLIED"
  | "EXPIRED_MESSAGING_WINDOW"
  | "RATE_LIMIT"
  | "NETWORK_FAILURE"
  | "UNSUPPORTED_OPERATION"
  | "UNKNOWN_ERROR";

export interface ClassifiedMetaError {
  category: MetaErrorCategory;
  title: string;
  description: string;
  troubleshooting: string;
  rawCode?: number;
  rawSubcode?: number;
  fbtraceId?: string;
  isRetryable: boolean;
}

function sanitizeErrorText(text: string): string {
  return text.replace(/access_token=[^&\s]+/gi, "access_token=[REDACTED]");
}

export function classifyMetaError(error: unknown): ClassifiedMetaError {
  if (typeof error === "object" && error !== null && "error" in error) {
    const metaErr = (
      error as {
        error: {
          message?: string;
          code?: number;
          error_subcode?: number;
          fbtrace_id?: string;
        };
      }
    ).error;
    const code = metaErr.code;
    const subcode = metaErr.error_subcode;
    const fbtraceId = metaErr.fbtrace_id;
    const msg = metaErr.message?.toLowerCase() || "";

    // Code 190: Invalid or expired OAuth access token
    if (code === 190) {
      if (subcode === 463 || subcode === 467 || msg.includes("expired")) {
        return {
          category: "EXPIRED_TOKEN",
          title: "Meta Access Token Expired",
          description: "The access token for this Instagram account has expired.",
          troubleshooting: "Reconnect your Instagram account or refresh the token from Connect Meta.",
          rawCode: code,
          rawSubcode: subcode,
          fbtraceId,
          isRetryable: false,
        };
      }
      return {
        category: "INVALID_TOKEN",
        title: "Invalid Meta Token",
        description: "The provided token was revoked, malformed, or invalid for this application.",
        troubleshooting: "Verify your Meta App ID, Secret, and reconnect the account.",
        rawCode: code,
        rawSubcode: subcode,
        fbtraceId,
        isRetryable: false,
      };
    }

    // Missing permissions or app review approval (Code 3, 200, or Code 10 with permission/capability message)
    if (
      code === 3 ||
      code === 200 ||
      msg.includes("permission") ||
      msg.includes("capability") ||
      msg.includes("not authorized")
    ) {
      return {
        category: "MISSING_PERMISSIONS",
        title: "Missing Meta API Permissions",
        description: sanitizeErrorText(
          metaErr.message ||
            "Your Meta App lacks required permissions (instagram_business_manage_comments / instagram_business_manage_messages or legacy equivalents)."
        ),
        troubleshooting:
          "Request permissions in Meta Developer App Review or add your test Instagram account as a Tester in the Meta App Dashboard.",
        rawCode: code,
        rawSubcode: subcode,
        fbtraceId,
        isRetryable: false,
      };
    }

    // Code 10 / 2534022 / 2018278: Outside allowed messaging window (7-day private reply rule or 24-hr DM/Messenger window)
    if (
      code === 10 ||
      subcode === 2534022 ||
      subcode === 2018278 ||
      msg.includes("outside") ||
      msg.includes("window")
    ) {
      return {
        category: "EXPIRED_MESSAGING_WINDOW",
        title: "Messaging Window Expired",
        description:
          "Meta allows private comment replies within 7 days of comment creation, and standard DMs/Messenger responses within 24 hours of customer interaction.",
        troubleshooting:
          "Ensure you are replying within Meta's active 24-hour Messenger window or 7-day comment private reply window.",
        rawCode: code,
        rawSubcode: subcode,
        fbtraceId,
        isRetryable: false,
      };
    }

    // Code 10900: Cannot send private reply to this comment as it has already received one
    if (code === 10900 || subcode === 10900 || msg.includes("already received") || msg.includes("already replied")) {
      return {
        category: "ALREADY_REPLIED",
        title: "Comment Already Received a Private Reply",
        description: "Meta strictly enforces a limit of one private reply per comment.",
        troubleshooting: "This comment was already replied to. Wait for the user to reply in DM to continue conversation.",
        rawCode: code,
        rawSubcode: subcode,
        fbtraceId,
        isRetryable: false,
      };
    }

    // Code 100 / subcodes 33, 2534014, 2534001: User/Comment/Account not found or mismatched IDs
    if (
      code === 100 ||
      subcode === 33 ||
      subcode === 2534014 ||
      subcode === 2534001 ||
      msg.includes("user cannot be found") ||
      msg.includes("matching user") ||
      msg.includes("does not exist") ||
      msg.includes("unsupported post request")
    ) {
      return {
        category: "INVALID_RESOURCE_OR_USER",
        title: "Meta Resource or Recipient Not Found",
        description: sanitizeErrorText(
          metaErr.message ||
            "The requested Instagram user, comment, or account could not be resolved by Meta Graph API."
        ),
        troubleshooting:
          "Verify you are using a genuine Meta Comment ID (not a demo ID), the correct Instagram Professional Account ID (not a Facebook Page ID), the comment was not deleted/hidden, and if your Meta App is in Development Mode ensure the commenter is an accepted App Tester.",
        rawCode: code,
        rawSubcode: subcode,
        fbtraceId,
        isRetryable: false,
      };
    }

    // Rate limits (Code 4, 17, 32, 613)
    if (code === 4 || code === 17 || code === 32 || code === 613 || msg.includes("rate limit")) {
      return {
        category: "RATE_LIMIT",
        title: "Meta API Rate Limit Reached",
        description: "Instagram messaging calls have exceeded the platform rate limit for this time window.",
        troubleshooting: "The request has been backed off. Meta will reset your rate limit window shortly.",
        rawCode: code,
        rawSubcode: subcode,
        fbtraceId,
        isRetryable: true,
      };
    }

    return {
      category: "UNKNOWN_ERROR",
      title: "Meta Graph API Error",
      description: sanitizeErrorText(metaErr.message || "An unexpected error was returned by Meta."),
      troubleshooting: "Check Meta Developer status and your app configuration.",
      rawCode: code,
      rawSubcode: subcode,
      fbtraceId,
      isRetryable: false,
    };
  }

  if (error instanceof Error) {
    const safeMsg = sanitizeErrorText(error.message);
    if (safeMsg.includes("fetch") || safeMsg.includes("network") || safeMsg.includes("ENOTFOUND")) {
      return {
        category: "NETWORK_FAILURE",
        title: "Network Connection Failure",
        description: "Unable to reach Meta Graph API servers.",
        troubleshooting: "Check internet connectivity and outbound HTTPS traffic to Meta Graph API.",
        isRetryable: true,
      };
    }

    return {
      category: "UNKNOWN_ERROR",
      title: "System Error",
      description: safeMsg,
      troubleshooting: "Check application logs for details.",
      isRetryable: false,
    };
  }

  return {
    category: "UNKNOWN_ERROR",
    title: "Unexpected Error",
    description: "An unknown error occurred during execution.",
    troubleshooting: "Retry the request or inspect system audit logs.",
    isRetryable: false,
  };
}
