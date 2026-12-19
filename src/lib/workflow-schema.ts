import { z } from "zod";

export const MatchTypeEnum = z.enum([
  "ANY_COMMENT",
  "CONTAINS_ANY",
  "CONTAINS_ALL",
  "EXACT_MATCH",
  "STARTS_WITH",
  "REGEX",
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
    name: z.string().min(1, "Name is required"),
    description: z.string().optional(),
    isActive: z.boolean().default(true),
    triggerConfig: z.object({
      type: z.literal("COMMENT_RECEIVED").default("COMMENT_RECEIVED"),
      postId: z.string().nullable().optional(),
      postIds: z.array(z.string()).optional(),
      selectedMedia: z.array(SelectedMediaItemSchema).optional(),
    }),
    conditionConfig: z.object({
      matchType: MatchTypeEnum,
      keywords: z.array(z.string()).default([]),
      excludedKeywords: z.array(z.string()).default([]),
      caseSensitive: z.boolean().default(false),
      postId: z.string().nullable().optional(),
      postIds: z.array(z.string()).optional(),
      postRules: z.array(PostRuleSchema).optional(),
    }),
    actionConfig: z.object({
      type: z.enum(["PRIVATE_REPLY", "DIRECT_MESSAGE"]).default("PRIVATE_REPLY"),
      dmEnabled: z.boolean().default(true),
      template: z.string().default(""),
      publicReplyEnabled: z.boolean().default(true),
      publicReplyTemplate: z.string().optional(),
      publicReplyTemplates: z.array(z.string()).optional(),
    }),
  })
  .superRefine((data, ctx) => {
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
  });
