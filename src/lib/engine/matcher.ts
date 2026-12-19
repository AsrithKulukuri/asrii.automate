export type MatchType =
  | "ANY_COMMENT"
  | "CONTAINS_ANY"
  | "CONTAINS_ALL"
  | "EXACT_MATCH"
  | "STARTS_WITH"
  | "REGEX";

export interface PostRuleConfig {
  postId: string;
  enabled?: boolean;
  matchType: MatchType;
  keywords?: string[];
  excludedKeywords?: string[];
  caseSensitive?: boolean;
  dmEnabled?: boolean;
  dmTemplate?: string;
  publicReplyEnabled?: boolean;
  publicReplyTemplates?: string[];
}

export interface ConditionConfig {
  matchType: MatchType;
  keywords?: string[];
  excludedKeywords?: string[];
  caseSensitive?: boolean;
  postId?: string | null; // Legacy single-post filter
  postIds?: string[]; // Multi-post/reel filter
  postRules?: PostRuleConfig[]; // Separate rules per selected post/reel
}

export interface ActionConfig {
  type: string;
  dmEnabled?: boolean;
  template: string;
  publicReplyEnabled?: boolean;
  publicReplyTemplate?: string;
  publicReplyTemplates?: string[];
}

export interface MatchResult {
  matched: boolean;
  reason: string;
  matchedKeyword?: string;
  matchedTrigger?: boolean;
  matchedPostRuleId?: string;
}

export interface EffectiveActionConfig {
  dmEnabled: boolean;
  dmTemplate: string;
  publicReplyEnabled: boolean;
  publicReplyTemplates: string[];
  usingPostRuleId?: string;
}

export const DEFAULT_PUBLIC_REPLY = "Done! Sent you a DM 📩";

export function resolveTargetPostIds(
  condition: ConditionConfig,
  triggerPostId?: string | null,
  triggerPostIds?: string[] | null
): string[] {
  const collected = new Set<string>();

  for (const id of triggerPostIds || []) {
    const trimmed = typeof id === "string" ? id.trim() : "";
    if (trimmed) collected.add(trimmed);
  }
  for (const id of condition.postIds || []) {
    const trimmed = typeof id === "string" ? id.trim() : "";
    if (trimmed) collected.add(trimmed);
  }
  if (condition.postId && condition.postId.trim() !== "") {
    collected.add(condition.postId.trim());
  }
  if (triggerPostId && triggerPostId.trim() !== "") {
    collected.add(triggerPostId.trim());
  }

  return Array.from(collected);
}

export function doesPostIdMatch(targetId: string, incomingId: string): boolean {
  const cleanTarget = (targetId || "").trim();
  const cleanIncoming = (incomingId || "").trim();
  if (!cleanTarget || !cleanIncoming) return false;
  if (cleanTarget === cleanIncoming) return true;

  // Allow matching bare Facebook Reel/Video/Post IDs (e.g. "123456789") against
  // Page-prefixed composite IDs ("{pageId}_{itemId}") when one side omits the prefix.
  const targetParts = cleanTarget.split("_");
  const incomingParts = cleanIncoming.split("_");
  if (targetParts.length === 1 && incomingParts.length === 2 && /^\d{5,30}$/.test(cleanTarget)) {
    return incomingParts[1] === cleanTarget;
  }
  if (incomingParts.length === 1 && targetParts.length === 2 && /^\d{5,30}$/.test(cleanIncoming)) {
    return targetParts[1] === cleanIncoming;
  }
  return false;
}

export function findPostRuleForPost(
  incomingPostId: string,
  condition: ConditionConfig
): PostRuleConfig | undefined {
  if (!incomingPostId || !Array.isArray(condition.postRules)) {
    return undefined;
  }
  const cleanPostId = incomingPostId.trim();
  return condition.postRules.find(
    (rule) => rule && rule.enabled !== false && Boolean(rule.postId) && doesPostIdMatch(rule.postId, cleanPostId)
  );
}

export function resolveEffectiveAction(
  incomingPostId: string,
  condition: ConditionConfig,
  action: ActionConfig
): EffectiveActionConfig {
  const postRule = findPostRuleForPost(incomingPostId, condition);

  const defaultPublicTemplates = (
    Array.isArray(action.publicReplyTemplates) && action.publicReplyTemplates.length > 0
      ? action.publicReplyTemplates
      : action.publicReplyTemplate
      ? [action.publicReplyTemplate]
      : [DEFAULT_PUBLIC_REPLY]
  )
    .map((t) => t.trim())
    .filter(Boolean);

  if (!postRule) {
    return {
      dmEnabled: action.dmEnabled !== false,
      dmTemplate: action.template || "Hey {{username}}! Thanks for your comment.",
      publicReplyEnabled: action.publicReplyEnabled !== false,
      publicReplyTemplates:
        defaultPublicTemplates.length > 0 ? defaultPublicTemplates : [DEFAULT_PUBLIC_REPLY],
    };
  }

  const rulePublicTemplates = Array.isArray(postRule.publicReplyTemplates)
    ? postRule.publicReplyTemplates.map((t) => t.trim()).filter(Boolean)
    : [];

  return {
    dmEnabled: postRule.dmEnabled ?? action.dmEnabled !== false,
    dmTemplate:
      postRule.dmTemplate && postRule.dmTemplate.trim()
        ? postRule.dmTemplate
        : action.template || "Hey {{username}}! Thanks for your comment.",
    publicReplyEnabled:
      postRule.publicReplyEnabled ?? action.publicReplyEnabled !== false,
    publicReplyTemplates:
      rulePublicTemplates.length > 0
        ? rulePublicTemplates
        : defaultPublicTemplates.length > 0
        ? defaultPublicTemplates
        : [DEFAULT_PUBLIC_REPLY],
    usingPostRuleId: postRule.postId,
  };
}

/**
 * Evaluates whether a comment matches the workflow's configured conditions (including multi-post targeting & per-post rules).
 */
export function evaluateCommentCondition(
  commentText: string,
  incomingPostId: string,
  condition: ConditionConfig,
  triggerPostId?: string | null,
  triggerPostIds?: string[] | null
): MatchResult {
  // 1. Post/Reel scope filter
  const targetPostIds = resolveTargetPostIds(condition, triggerPostId, triggerPostIds);
  if (targetPostIds.length > 0) {
    const cleanIncomingPostId = (incomingPostId || "").trim();
    const matchesTarget = targetPostIds.some((targetId) =>
      doesPostIdMatch(targetId, cleanIncomingPostId)
    );
    if (!matchesTarget) {
      return {
        matched: false,
        reason: `Comment post ID (${incomingPostId}) does not match target post ID (${targetPostIds.join(", ")})`,
      };
    }
  }

  // 2. Resolve per-post rule override if configured for this specific post/reel
  const postRule = findPostRuleForPost(incomingPostId, condition);
  const activeRule = postRule
    ? {
        matchType: postRule.matchType,
        keywords: postRule.keywords,
        excludedKeywords: postRule.excludedKeywords,
        caseSensitive: postRule.caseSensitive,
      }
    : condition;

  const rawComment = commentText || "";
  const comment = activeRule.caseSensitive ? rawComment : rawComment.toLowerCase();

  // 3. Check excluded keywords first (Spam protection)
  const excluded = activeRule.excludedKeywords || [];
  for (const exc of excluded) {
    const term = activeRule.caseSensitive ? exc.trim() : exc.trim().toLowerCase();
    if (term && comment.includes(term)) {
      return {
        matched: false,
        reason: `Comment contains excluded keyword: "${exc}"`,
        matchedPostRuleId: postRule?.postId,
      };
    }
  }

  // 4. Match types
  switch (activeRule.matchType) {
    case "ANY_COMMENT":
      return {
        matched: true,
        reason: postRule
          ? `Matched ANY_COMMENT rule for post ${postRule.postId}`
          : "Matched ANY_COMMENT condition rule",
        matchedPostRuleId: postRule?.postId,
      };

    case "EXACT_MATCH": {
      const keywords = activeRule.keywords || [];
      for (const kw of keywords) {
        const term = activeRule.caseSensitive ? kw.trim() : kw.trim().toLowerCase();
        if (comment.trim() === term) {
          return {
            matched: true,
            reason: `Exact match with keyword: "${kw}"`,
            matchedKeyword: kw,
            matchedPostRuleId: postRule?.postId,
          };
        }
      }
      return {
        matched: false,
        reason: `Comment text "${rawComment}" did not exactly match any configured keywords`,
        matchedPostRuleId: postRule?.postId,
      };
    }

    case "STARTS_WITH": {
      const keywords = activeRule.keywords || [];
      for (const kw of keywords) {
        const term = activeRule.caseSensitive ? kw.trim() : kw.trim().toLowerCase();
        if (comment.trim().startsWith(term)) {
          return {
            matched: true,
            reason: `Comment starts with keyword: "${kw}"`,
            matchedKeyword: kw,
            matchedPostRuleId: postRule?.postId,
          };
        }
      }
      return {
        matched: false,
        reason: `Comment does not start with any configured keywords`,
        matchedPostRuleId: postRule?.postId,
      };
    }

    case "CONTAINS_ALL": {
      const keywords = (activeRule.keywords || []).map((k) => k.trim()).filter(Boolean);
      if (keywords.length === 0) {
        return {
          matched: true,
          reason: "No keywords required",
          matchedPostRuleId: postRule?.postId,
        };
      }
      for (const kw of keywords) {
        const term = activeRule.caseSensitive ? kw : kw.toLowerCase();
        if (!comment.includes(term)) {
          return {
            matched: false,
            reason: `Missing required keyword: "${kw}"`,
            matchedPostRuleId: postRule?.postId,
          };
        }
      }
      return {
        matched: true,
        reason: `Contains all required keywords (${keywords.join(", ")})`,
        matchedPostRuleId: postRule?.postId,
      };
    }

    case "REGEX": {
      const patterns = activeRule.keywords || [];
      for (const pattern of patterns) {
        try {
          const regex = new RegExp(pattern, activeRule.caseSensitive ? "" : "i");
          if (regex.test(rawComment)) {
            return {
              matched: true,
              reason: `Matched regular expression: /${pattern}/`,
              matchedKeyword: pattern,
              matchedPostRuleId: postRule?.postId,
            };
          }
        } catch (e) {
          return {
            matched: false,
            reason: `Invalid regular expression pattern: ${pattern} (${(e as Error).message})`,
            matchedPostRuleId: postRule?.postId,
          };
        }
      }
      return {
        matched: false,
        reason: "Comment did not match regex pattern",
        matchedPostRuleId: postRule?.postId,
      };
    }

    case "CONTAINS_ANY":
    default: {
      const keywords = (activeRule.keywords || []).map((k) => k.trim()).filter(Boolean);
      if (keywords.length === 0) {
        return {
          matched: true,
          reason: "No keywords specified, accepted by default",
          matchedPostRuleId: postRule?.postId,
        };
      }
      for (const kw of keywords) {
        const term = activeRule.caseSensitive ? kw : kw.toLowerCase();
        if (comment.includes(term)) {
          return {
            matched: true,
            reason: postRule
              ? `Contains keyword "${kw}" (custom rule for post ${postRule.postId})`
              : `Contains keyword: "${kw}"`,
            matchedKeyword: kw,
            matchedPostRuleId: postRule?.postId,
          };
        }
      }
      return {
        matched: false,
        reason: `Comment does not contain any of the configured keywords: [${keywords.join(", ")}]`,
        matchedPostRuleId: postRule?.postId,
      };
    }
  }
}

/**
 * Replaces message template variables with runtime values.
 * Supports: {{username}}, {{name}}, {{comment}}, {{message}}
 */
export function renderMessageTemplate(
  template: string,
  variables: { username?: string; name?: string; comment?: string; message?: string }
): string {
  let result = template;
  const resolvedName = variables.username ?? variables.name;
  if (resolvedName !== undefined) {
    result = result.replace(/{{\s*(username|name)\s*}}/gi, () => resolvedName);
  }
  const resolvedText = variables.comment ?? variables.message;
  if (resolvedText !== undefined) {
    result = result.replace(/{{\s*(comment|message)\s*}}/gi, () => resolvedText);
  }
  return result;
}

/**
 * Selects and renders a public comment reply from rotating variations or fallback default.
 */
export function pickPublicReplyMessage(
  templates: string[] | undefined,
  fallbackTemplate: string | undefined,
  variables: { username?: string; comment?: string }
): string {
  const candidates = (templates || [])
    .map((t) => t.trim())
    .filter(Boolean);

  if (candidates.length === 0 && fallbackTemplate && fallbackTemplate.trim()) {
    candidates.push(fallbackTemplate.trim());
  }
  if (candidates.length === 0) {
    candidates.push(DEFAULT_PUBLIC_REPLY);
  }

  const chosen =
    candidates.length === 1
      ? candidates[0]
      : candidates[Math.floor(Math.random() * candidates.length)];

  return renderMessageTemplate(chosen, variables).slice(0, 1000);
}
