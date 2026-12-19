import { z } from "zod";

export const PlatformEnum = z.enum(["INSTAGRAM", "FACEBOOK"]);

export const MatchTypeEnum = z.enum([
  "ANY_COMMENT",
  "CONTAINS_ANY",
  "CONTAINS_ALL",
  "EXACT_MATCH",
  "STARTS_WITH",
  "REGEX",
]);

export const TriggerTypeEnum = z.enum([
  // Instagram
  "COMMENT_RECEIVED",
  // Facebook Messenger & Comments
  "MESSENGER_MESSAGE",
  "MESSENGER_WELCOME",
  "MESSENGER_POSTBACK",
  "MESSENGER_DEFAULT",
  "FACEBOOK_COMMENT",
]);

export const ActionTypeEnum = z.enum([
  // Instagram
  "PRIVATE_REPLY",
  "DIRECT_MESSAGE",
  // Facebook Messenger & Comments
  "MESSENGER_REPLY",
  "HUMAN_HANDOVER",
  "FACEBOOK_COMMENT_REPLY",
]);

export const ConversationFilterEnum = z.enum([
  "ANY",
  "FIRST_MESSAGE",
  "RETURNING_USER",
]);

export const SelectedMediaItemSchema = z.object({
  id: z.string().min(1),
  caption: z.string().optional(),
  mediaType: z.string().optional(),
  mediaProductType: z.string().optional(),
  thumbnailUrl: z.string().optional(),
  permalink: z.string().optional(),
});

export const PostRuleSchema = z.object({
  postId: z.string().min(1),
  enabled: z.boolean().default(true),
  matchType: MatchTypeEnum.default("CONTAINS_ANY"),
  keywords: z.array(z.string()).default([]),
  excludedKeywords: z.array(z.string()).default([]),
  caseSensitive: z.boolean().default(false),
  dmEnabled: z.boolean().optional(),
  dmTemplate: z.string().optional(),
  publicReplyEnabled: z.boolean().optional(),
  publicReplyTemplates: z.array(z.string()).optional(),
});

export const WorkflowSchema = z
  .object({
    platform: PlatformEnum.default("INSTAGRAM"),
    facebookPageId: z.string().nullable().optional(),
    name: z.string().min(1, "Name is required"),
    description: z.string().optional(),
    isActive: z.boolean().default(true),
    triggerConfig: z.object({
      type: TriggerTypeEnum.default("COMMENT_RECEIVED"),
      postId: z.string().nullable().optional(),
      postIds: z.array(z.string()).optional(),
      selectedMedia: z.array(SelectedMediaItemSchema).optional(),
      pageId: z.string().nullable().optional(),
      postbackPayload: z.string().optional(),
    }),
    conditionConfig: z.object({
      matchType: MatchTypeEnum.default("CONTAINS_ANY"),
      keywords: z.array(z.string()).default([]),
      excludedKeywords: z.array(z.string()).default([]),
      caseSensitive: z.boolean().default(false),
      postId: z.string().nullable().optional(),
      postIds: z.array(z.string()).optional(),
      postRules: z.array(PostRuleSchema).optional(),
      conversationFilter: ConversationFilterEnum.optional(),
      requireActiveWindow: z.boolean().optional(),
    }),
    actionConfig: z.object({
      type: ActionTypeEnum.default("PRIVATE_REPLY"),
      dmEnabled: z.boolean().default(true),
      template: z.string().default(""),
      publicReplyEnabled: z.boolean().default(true),
      publicReplyTemplate: z.string().optional(),
      publicReplyTemplates: z.array(z.string()).optional(),
      handoverTargetAppId: z.string().optional(),
      handoverNote: z.string().optional(),
    }),
  })
  .superRefine((data, ctx) => {
    if (data.platform === "INSTAGRAM") {
      if (data.triggerConfig.type !== "COMMENT_RECEIVED") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Instagram workflows must use COMMENT_RECEIVED trigger",
          path: ["triggerConfig", "type"],
        });
      }
      if (
        data.actionConfig.type !== "PRIVATE_REPLY" &&
        data.actionConfig.type !== "DIRECT_MESSAGE"
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Instagram workflows must use PRIVATE_REPLY or DIRECT_MESSAGE action",
          path: ["actionConfig", "type"],
        });
      }
      const dmEnabled = data.actionConfig.dmEnabled !== false;
      const publicEnabled = data.actionConfig.publicReplyEnabled !== false;
      if (!dmEnabled && !publicEnabled) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Enable at least Private DM Reply or Public Comment Reply",
          path: ["actionConfig"],
        });
      }
      if (dmEnabled && !data.actionConfig.template.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Private DM message template cannot be empty when DM Reply is enabled",
          path: ["actionConfig", "template"],
        });
      }
      return;
    }

    // FACEBOOK workflow validation
    const fbTriggers = new Set([
      "MESSENGER_MESSAGE",
      "MESSENGER_WELCOME",
      "MESSENGER_POSTBACK",
      "MESSENGER_DEFAULT",
      "FACEBOOK_COMMENT",
    ]);
    if (!fbTriggers.has(data.triggerConfig.type)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Facebook workflows require a valid Facebook Messenger or Page Comment trigger",
        path: ["triggerConfig", "type"],
      });
    }

    const fbActions = new Set(["MESSENGER_REPLY", "HUMAN_HANDOVER", "FACEBOOK_COMMENT_REPLY"]);
    if (!fbActions.has(data.actionConfig.type)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Facebook workflows require MESSENGER_REPLY, HUMAN_HANDOVER, or FACEBOOK_COMMENT_REPLY",
        path: ["actionConfig", "type"],
      });
    }

    if (data.triggerConfig.type === "FACEBOOK_COMMENT") {
      const dmEnabled = data.actionConfig.dmEnabled !== false;
      const publicEnabled = data.actionConfig.publicReplyEnabled !== false;
      if (!dmEnabled && !publicEnabled) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Enable at least Messenger Private Reply or Public Facebook Comment Reply",
          path: ["actionConfig"],
        });
      }
      if (dmEnabled && !data.actionConfig.template.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Messenger Private Reply template cannot be empty when enabled",
          path: ["actionConfig", "template"],
        });
      }
    } else if (
      data.actionConfig.type === "MESSENGER_REPLY" &&
      !data.actionConfig.template.trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Messenger reply message template cannot be empty",
        path: ["actionConfig", "template"],
      });
    }
  });
