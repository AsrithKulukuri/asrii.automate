import type { MetaApiErrorResponse } from "../types";

export interface FacebookPageInfo {
  id: string;
  name: string;
  category?: string;
  pictureUrl?: string;
  accessToken?: string;
  tasks?: string[];
}

export interface FacebookPostItem {
  id: string;
  message?: string;
  createdTime?: string;
  permalinkUrl?: string;
  pictureUrl?: string;
  commentsCount?: number;
  mediaType?: "POST" | "REEL" | "VIDEO" | "PHOTO";
  mediaProductType?: "POST" | "REELS";
  videoId?: string;
}

export interface FacebookCommentItem {
  id: string;
  message: string;
  fromId?: string;
  fromName: string;
  createdTime?: string;
  parentId?: string;
}

export interface FacebookConversationItem {
  id: string;
  updatedTime?: string;
  snippet?: string;
  participantPsid?: string;
  participantName?: string;
}

export interface FacebookSendResponse {
  recipient_id: string;
  message_id: string;
}

export interface FacebookPermissionValidationResult {
  valid: boolean;
  grantedScopes: string[];
  missingScopes: string[];
  missingRecommendedCommentScopes: string[];
  verifiedVia: "debug_token" | "me_permissions" | "capability_probes" | "unverified";
  tokenType?: "PAGE" | "USER" | "UNKNOWN";
  resolvedPageId?: string;
  expiresAt?: Date | null;
  error?: string;
}

export interface FacebookScopeEvaluation {
  scopes: string[];
  requiredScopes: string[];
  missingPermissions: string[];
  missingRecommendedCommentPermissions: string[];
  hasRequiredPermissions: boolean;
  hasCommentReplyPermission: boolean;
}

export interface FacebookMessagingWebhookItem {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    app_id?: number;
    quick_reply?: { payload?: string };
    attachments?: Array<{ type?: string; payload?: Record<string, unknown> }>;
  };
  postback?: {
    mid?: string;
    title?: string;
    payload?: string;
  };
  delivery?: {
    mids?: string[];
    watermark?: number;
    seq?: number;
  };
  read?: {
    watermark?: number;
    seq?: number;
  };
  reaction?: {
    mid?: string;
    action?: "react" | "unreact" | string;
    emoji?: string;
    reaction?: string;
  };
  pass_thread_control?: {
    new_owner_app_id?: number | string;
    metadata?: string;
  };
  take_thread_control?: {
    previous_owner_app_id?: number | string;
    metadata?: string;
  };
  request_thread_control?: {
    requested_owner_app_id?: number | string;
    metadata?: string;
  };
  [key: string]: unknown;
}

export interface FacebookFeedChangeValue {
  item?: string;
  verb?: string;
  comment_id?: string;
  id?: string;
  post_id?: string;
  video_id?: string;
  photo_id?: string;
  parent_id?: string;
  message?: string;
  text?: string;
  created_time?: number;
  from?: {
    id?: string;
    name?: string;
  };
  sender_id?: string;
  sender_name?: string;
}

export type FacebookWebhookEventKind =
  | "MESSAGE_RECEIVED"
  | "POSTBACK_RECEIVED"
  | "PAGE_COMMENT_RECEIVED"
  | "MESSAGE_DELIVERY"
  | "MESSAGE_READ"
  | "MESSAGE_REACTION"
  | "HANDOVER_PASS_THREAD_CONTROL"
  | "HANDOVER_TAKE_THREAD_CONTROL"
  | "SELF_ECHO_IGNORED"
  | "UNSUPPORTED_EVENT";

export interface ExtractedFacebookEvent {
  eventId: string;
  kind: FacebookWebhookEventKind;
  pageId: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
  messageId?: string;
  postbackPayload?: string;
  postbackTitle?: string;
  quickReplyPayload?: string;
  commentId?: string;
  postId?: string;
  parentId?: string;
  deliveryMids?: string[];
  watermark?: number;
  reactionEmoji?: string;
  reactionAction?: string;
  handoverAppId?: string;
  handoverMetadata?: string;
  rawSubEvent?: string;
}

export type { MetaApiErrorResponse };
