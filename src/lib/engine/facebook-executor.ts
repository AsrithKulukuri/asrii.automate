import { prisma } from "../db";
import { classifyMetaError, type ClassifiedMetaError } from "../meta/errors";
import { isMockOrDemoIdentifier } from "../meta/config";
import {
  FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
  getFacebookGraphApiVersion,
  isLiveFacebookEnabled,
  isValidFacebookPageId,
  isValidFacebookResourceId,
} from "../meta/facebook/config";
import {
  passMessengerThreadControl,
  sendFacebookCommentPrivateReply,
  sendFacebookPublicCommentReply,
  sendMessengerMessage,
} from "../meta/facebook/api";
import { decryptFacebookPageToken } from "../meta/facebook/token-service";
import {
  evaluateCommentCondition,
  pickPublicReplyMessage,
  renderMessageTemplate,
  resolveEffectiveAction,
  type ActionConfig,
  type ConditionConfig,
} from "./matcher";
import type { ExecutionStepLog } from "./executor";

export interface ExecuteFacebookWorkflowInput {
  workflowId: string;
  workspaceId: string;
  mode: "MOCK" | "LIVE";
  facebookPageRecordId?: string;
  event: {
    eventId?: string;
    kind: "MESSAGE_RECEIVED" | "POSTBACK_RECEIVED" | "PAGE_COMMENT_RECEIVED";
    pageId: string;
    senderId: string;
    senderName: string;
    text: string;
    postId?: string;
    commentId?: string;
    postbackPayload?: string;
    postbackTitle?: string;
    isFirstMessage?: boolean;
    messageCount?: number;
    handedOverToHuman?: boolean;
    lastUserMessageAt?: number;
    createdTime?: number;
  };
}

export interface FacebookExecutionResult {
  executionId: string;
  platform: "FACEBOOK";
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "UNSUPPORTED";
  mode: "MOCK" | "LIVE";
  workflowName: string;
  triggerType: string;
  durationMs: number;
  timeline: ExecutionStepLog[];
  generatedMessage?: string;
  generatedPublicReply?: string;
  handoverTriggered?: boolean;
  responsePayload: Record<string, unknown>;
  errorMessage?: string;
}

interface FacebookTriggerConfig {
  type?: string;
  pageId?: string | null;
  postId?: string | null;
  postIds?: string[];
  postbackPayload?: string;
}

interface FacebookConditionConfig extends ConditionConfig {
  conversationFilter?: "ANY" | "FIRST_MESSAGE" | "RETURNING_USER";
  requireActiveWindow?: boolean;
}

interface FacebookActionConfig extends ActionConfig {
  handoverTargetAppId?: string;
  handoverNote?: string;
}

export async function executeFacebookWorkflow(
  input: ExecuteFacebookWorkflowInput
): Promise<FacebookExecutionResult> {
  if (input.mode === "LIVE" && !isLiveFacebookEnabled()) {
    throw new Error(
      "Live Facebook dispatch is disabled on the server (ENABLE_LIVE_FACEBOOK is not 'true'). Use MOCK mode or enable ENABLE_LIVE_FACEBOOK=true."
    );
  }

  const startTime = Date.now();
  const timeline: ExecutionStepLog[] = [];

  function recordStep(
    step: string,
    status: ExecutionStepLog["status"],
    description: string,
    details?: Record<string, unknown>
  ) {
    timeline.push({
      step,
      status,
      durationMs: Date.now() - startTime,
      description,
      details,
    });
  }

  recordStep(
    "INPUT_RECEIVED",
    "SUCCESS",
    input.mode === "LIVE"
      ? `Live Facebook ${input.event.kind} event normalized`
      : `Simulated Facebook ${input.event.kind} event validated`,
    {
      platform: "FACEBOOK",
      mode: input.mode,
      kind: input.event.kind,
      pageId: input.event.pageId,
      postId: input.event.postId,
      commentId: input.event.commentId,
      senderPreview: input.event.senderName,
      textPreview: input.event.text.slice(0, 40),
    }
  );

  // Load workflow cleanly (platform-isolated)
  const workflow = await prisma.workflow.findUnique({
    where: { id: input.workflowId },
    include: { facebookPage: true },
  });

  if (!workflow || workflow.workspaceId !== input.workspaceId) {
    recordStep("WORKFLOW_NOT_FOUND", "FAILED", `Workflow ${input.workflowId} not found in workspace`);
    return {
      executionId: "fb_exec_err_" + Date.now(),
      platform: "FACEBOOK",
      status: "FAILED",
      mode: input.mode,
      workflowName: "Unknown",
      triggerType: "UNKNOWN",
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { error: "Workflow not found" },
      errorMessage: "Workflow not found",
    };
  }

  if (workflow.platform !== "FACEBOOK") {
    recordStep(
      "PLATFORM_ISOLATION_GUARD",
      "FAILED",
      `Cross-platform isolation blocked execution: workflow ${workflow.id} belongs to ${workflow.platform}, not FACEBOOK.`
    );
    return {
      executionId: "fb_exec_iso_" + Date.now(),
      platform: "FACEBOOK",
      status: "FAILED",
      mode: input.mode,
      workflowName: workflow.name,
      triggerType: "ISOLATED",
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { error: "Cross-platform isolation violation: non-FACEBOOK workflow" },
      errorMessage: "Non-FACEBOOK workflow cannot execute Facebook events",
    };
  }

  let triggerConfig: FacebookTriggerConfig = { type: "MESSENGER_MESSAGE" };
  let conditionConfig: FacebookConditionConfig = { matchType: "CONTAINS_ANY" };
  let actionConfig: FacebookActionConfig = {
    type: "MESSENGER_REPLY",
    dmEnabled: true,
    template: "Hi {{username}}! Thanks for messaging us. How can we help today?",
    publicReplyEnabled: false,
  };

  try {
    triggerConfig = JSON.parse(workflow.triggerConfig);
  } catch {
    // default
  }
  try {
    conditionConfig = JSON.parse(workflow.conditionConfig);
  } catch {
    // default
  }
  try {
    actionConfig = JSON.parse(workflow.actionConfig);
  } catch {
    // default
  }

  const triggerType = triggerConfig.type || "MESSENGER_MESSAGE";

  recordStep("WORKFLOW_LOADED", "SUCCESS", `Loaded Facebook workflow "${workflow.name}"`, {
    platform: "FACEBOOK",
    triggerType,
    actionType: actionConfig.type,
    isActive: workflow.isActive,
  });

  if (!workflow.isActive) {
    recordStep("WORKFLOW_INACTIVE", "SKIPPED", "Workflow is paused/inactive. Execution skipped.");
    return {
      executionId: "fb_exec_skipped_" + Date.now(),
      platform: "FACEBOOK",
      status: "SKIPPED",
      mode: input.mode,
      workflowName: workflow.name,
      triggerType,
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { reason: "Workflow is inactive" },
    };
  }

  // Respect Human Handover pause on automated Messenger replies
  if (input.event.handedOverToHuman && triggerType !== "FACEBOOK_COMMENT") {
    recordStep(
      "HANDOVER_ACTIVE_CHECK",
      "SKIPPED",
      "Conversation is currently handed over to a human agent. Automated bot reply suppressed."
    );
    const execution = await prisma.workflowExecution.create({
      data: {
        workflowId: workflow.id,
        platform: "FACEBOOK",
        triggerEventId: input.event.eventId || `fb_${Date.now()}`,
        status: "SKIPPED",
        mode: input.mode,
        inputPayload: JSON.stringify({
          pageId: input.event.pageId,
          senderId: input.event.senderId,
          username: input.event.senderName,
          text: input.event.text,
        }),
        executionLogs: JSON.stringify(timeline),
        durationMs: Date.now() - startTime,
      },
    });
    return {
      executionId: execution.id,
      platform: "FACEBOOK",
      status: "SKIPPED",
      mode: input.mode,
      workflowName: workflow.name,
      triggerType,
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { skipped: true, reason: "Conversation handed over to human agent" },
    };
  }

  // Page binding isolation: if workflow targets a specific Facebook Page ID
  const boundPageId =
    triggerConfig.pageId?.trim() || workflow.facebookPage?.pageId?.trim() || null;
  if (boundPageId && input.event.pageId && boundPageId !== input.event.pageId.trim()) {
    recordStep(
      "PAGE_SCOPE_CHECK",
      "SKIPPED",
      `Event Page ID (${input.event.pageId}) does not match workflow's bound Page ID (${boundPageId}).`
    );
    return {
      executionId: "fb_exec_page_skip_" + Date.now(),
      platform: "FACEBOOK",
      status: "SKIPPED",
      mode: input.mode,
      workflowName: workflow.name,
      triggerType,
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { reason: "Facebook Page ID mismatch" },
    };
  }

  // Trigger compatibility check
  const skipTrigger = async (reason: string) => {
    recordStep("TRIGGER_EVALUATED", "SKIPPED", reason, {
      expectedTrigger: triggerType,
      receivedKind: input.event.kind,
    });
    const execution = await prisma.workflowExecution.create({
      data: {
        workflowId: workflow.id,
        platform: "FACEBOOK",
        triggerEventId: input.event.eventId || `fb_${Date.now()}`,
        status: "SKIPPED",
        mode: input.mode,
        inputPayload: JSON.stringify({
          pageId: input.event.pageId,
          postId: input.event.postId,
          commentId: input.event.commentId,
          senderId: input.event.senderId,
          username: input.event.senderName,
          text: input.event.text,
        }),
        executionLogs: JSON.stringify(timeline),
        durationMs: Date.now() - startTime,
      },
    });
    return {
      executionId: execution.id,
      platform: "FACEBOOK" as const,
      status: "SKIPPED" as const,
      mode: input.mode,
      workflowName: workflow.name,
      triggerType,
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { matched: false, reason },
    };
  };

  if (triggerType === "FACEBOOK_COMMENT" && input.event.kind !== "PAGE_COMMENT_RECEIVED") {
    return skipTrigger("Workflow listens for Facebook Page comments, not Messenger messages.");
  }

  if (triggerType !== "FACEBOOK_COMMENT" && input.event.kind === "PAGE_COMMENT_RECEIVED") {
    return skipTrigger("Workflow listens for Messenger events, not Page feed comments.");
  }

  if (triggerType === "MESSENGER_POSTBACK") {
    if (input.event.kind !== "POSTBACK_RECEIVED") {
      return skipTrigger("Workflow requires a Messenger Postback event.");
    }
    if (
      triggerConfig.postbackPayload &&
      triggerConfig.postbackPayload.trim().toLowerCase() !==
        (input.event.postbackPayload || "").trim().toLowerCase()
    ) {
      return skipTrigger(
        `Postback payload "${input.event.postbackPayload || ""}" did not match "${triggerConfig.postbackPayload}".`
      );
    }
  }

  if (triggerType === "MESSENGER_WELCOME") {
    const isGetStarted =
      input.event.kind === "POSTBACK_RECEIVED" &&
      (!triggerConfig.postbackPayload ||
        (input.event.postbackPayload || "").toUpperCase() === "GET_STARTED" ||
        input.event.postbackPayload?.toLowerCase() === triggerConfig.postbackPayload.toLowerCase());
    const isFirstMsg = input.event.isFirstMessage === true || (input.event.messageCount ?? 1) <= 1;

    if (!isGetStarted && !isFirstMsg) {
      return skipTrigger("Welcome workflow applies only to first-time conversations or Get Started postbacks.");
    }
  }

  // Conversation filter condition
  if (conditionConfig.conversationFilter === "FIRST_MESSAGE") {
    const first = input.event.isFirstMessage === true || (input.event.messageCount ?? 1) <= 1;
    if (!first) {
      return skipTrigger("Conversation filter requires a first-time user interaction.");
    }
  } else if (conditionConfig.conversationFilter === "RETURNING_USER") {
    const returning = (input.event.messageCount ?? 1) > 1 && input.event.isFirstMessage !== true;
    if (!returning) {
      return skipTrigger("Conversation filter requires a returning conversation.");
    }
  }

  // Condition evaluation (keyword matching / Page post targeting / excluded keywords)
  const effectiveCondition: ConditionConfig =
    triggerType === "MESSENGER_DEFAULT" || triggerType === "MESSENGER_WELCOME"
      ? {
          ...conditionConfig,
          matchType:
            conditionConfig.keywords && conditionConfig.keywords.length > 0
              ? conditionConfig.matchType
              : "ANY_COMMENT",
        }
      : conditionConfig;

  const matchResult = evaluateCommentCondition(
    input.event.text,
    input.event.postId || "",
    effectiveCondition,
    triggerConfig.postId,
    triggerConfig.postIds
  );

  if (!matchResult.matched) {
    recordStep("CONDITION_EVALUATED", "SKIPPED", `Condition not met: ${matchResult.reason}`, {
      matchType: effectiveCondition.matchType,
      matchedPostRuleId: matchResult.matchedPostRuleId,
    });
    const execution = await prisma.workflowExecution.create({
      data: {
        workflowId: workflow.id,
        platform: "FACEBOOK",
        triggerEventId: input.event.eventId || `fb_${Date.now()}`,
        status: "SKIPPED",
        mode: input.mode,
        inputPayload: JSON.stringify({
          pageId: input.event.pageId,
          postId: input.event.postId,
          commentId: input.event.commentId,
          senderId: input.event.senderId,
          username: input.event.senderName,
          text: input.event.text,
        }),
        executionLogs: JSON.stringify(timeline),
        durationMs: Date.now() - startTime,
      },
    });
    return {
      executionId: execution.id,
      platform: "FACEBOOK",
      status: "SKIPPED",
      mode: input.mode,
      workflowName: workflow.name,
      triggerType,
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { matched: false, reason: matchResult.reason },
    };
  }

  recordStep("CONDITION_MATCHED", "SUCCESS", `Condition matched: ${matchResult.reason}`, {
    matchedKeyword: matchResult.matchedKeyword,
    matchType: effectiveCondition.matchType,
    matchedPostRuleId: matchResult.matchedPostRuleId,
  });

  // Resolve effective message / public comment action
  const effectiveAction =
    triggerType === "FACEBOOK_COMMENT"
      ? resolveEffectiveAction(input.event.postId || "", effectiveCondition, actionConfig)
      : {
          dmEnabled:
            actionConfig.type === "HUMAN_HANDOVER"
              ? Boolean(actionConfig.template?.trim())
              : actionConfig.dmEnabled !== false,
          dmTemplate: actionConfig.template || "",
          publicReplyEnabled: false,
          publicReplyTemplates: [],
          usingPostRuleId: undefined,
        };

  let messageText = "";
  if (effectiveAction.dmEnabled && effectiveAction.dmTemplate.trim()) {
    messageText = renderMessageTemplate(effectiveAction.dmTemplate, {
      username: input.event.senderName,
      name: input.event.senderName,
      comment: input.event.text,
      message: input.event.text,
    });

    const maxChars = triggerType === "FACEBOOK_COMMENT" ? 1000 : 2000;
    if (messageText.length > maxChars) {
      messageText = messageText.slice(0, maxChars - 3) + "...";
    }

    recordStep("MESSAGE_COMPOSED", "SUCCESS", "Generated Facebook reply from template", {
      characterCount: messageText.length,
      renderedPreview: messageText.slice(0, 60) + (messageText.length > 60 ? "..." : ""),
    });
  } else {
    recordStep("MESSAGE_COMPOSED", "INFO", "No text message required for this step", {
      actionType: actionConfig.type,
    });
  }

  const publicReplyText =
    triggerType === "FACEBOOK_COMMENT" && effectiveAction.publicReplyEnabled
      ? pickPublicReplyMessage(effectiveAction.publicReplyTemplates, undefined, {
          username: input.event.senderName,
          comment: input.event.text,
        })
      : undefined;

  // Policy validation (Meta 7-day private reply rule OR 24-hour Messenger window)
  if (triggerType === "FACEBOOK_COMMENT" && effectiveAction.dmEnabled) {
    if (input.event.createdTime) {
      const ageInDays = (Date.now() - input.event.createdTime) / (1000 * 60 * 60 * 24);
      if (ageInDays > 7) {
        recordStep(
          "POLICY_CHECK",
          "FAILED",
          "Meta Policy Violation: Comment is older than 7 days. Private reply prohibited."
        );
        const execution = await prisma.workflowExecution.create({
          data: {
            workflowId: workflow.id,
            platform: "FACEBOOK",
            triggerEventId: input.event.eventId || `fb_${Date.now()}`,
            status: "UNSUPPORTED",
            mode: input.mode,
            inputPayload: JSON.stringify(input.event),
            executionLogs: JSON.stringify(timeline),
            durationMs: Date.now() - startTime,
            errorMessage: "Comment is older than 7 days (Meta private reply window expired)",
          },
        });
        return {
          executionId: execution.id,
          platform: "FACEBOOK",
          status: "UNSUPPORTED",
          mode: input.mode,
          workflowName: workflow.name,
          triggerType,
          durationMs: Date.now() - startTime,
          timeline,
          generatedMessage: messageText,
          generatedPublicReply: publicReplyText,
          responsePayload: { error: "Outside 7-day comment private reply window" },
          errorMessage: "Comment is older than 7 days",
        };
      }
    }

    if (input.event.commentId) {
      const existingReply = await prisma.messageLog.findFirst({
        where: {
          workspaceId: input.workspaceId,
          platform: "FACEBOOK",
          commentId: input.event.commentId,
          status: "SENT",
        },
      });
      if (existingReply) {
        recordStep(
          "POLICY_CHECK",
          "FAILED",
          "Meta Policy Violation: Facebook comment already received a private reply."
        );
        const execution = await prisma.workflowExecution.create({
          data: {
            workflowId: workflow.id,
            platform: "FACEBOOK",
            triggerEventId: input.event.eventId || `fb_${Date.now()}`,
            status: "UNSUPPORTED",
            mode: input.mode,
            inputPayload: JSON.stringify(input.event),
            executionLogs: JSON.stringify(timeline),
            durationMs: Date.now() - startTime,
            errorMessage: "Comment has already received a private reply",
          },
        });
        return {
          executionId: execution.id,
          platform: "FACEBOOK",
          status: "UNSUPPORTED",
          mode: input.mode,
          workflowName: workflow.name,
          triggerType,
          durationMs: Date.now() - startTime,
          timeline,
          generatedMessage: messageText,
          generatedPublicReply: publicReplyText,
          responsePayload: { error: "Comment already received a private reply" },
          errorMessage: "Comment already received a private reply",
        };
      }
    }

    recordStep("POLICY_VALIDATION", "SUCCESS", "Passed Facebook 7-day Private Reply rules");
  } else if (triggerType !== "FACEBOOK_COMMENT") {
    // 24-hour Messenger standard messaging window check
    if (input.event.lastUserMessageAt) {
      const ageInHours = (Date.now() - input.event.lastUserMessageAt) / (1000 * 60 * 60);
      if (ageInHours > 24) {
        recordStep(
          "POLICY_CHECK",
          "FAILED",
          "Meta Messenger 24-hour standard messaging window expired. Unsolicited outbound messages are prohibited."
        );
        const execution = await prisma.workflowExecution.create({
          data: {
            workflowId: workflow.id,
            platform: "FACEBOOK",
            triggerEventId: input.event.eventId || `fb_${Date.now()}`,
            status: "UNSUPPORTED",
            mode: input.mode,
            inputPayload: JSON.stringify(input.event),
            executionLogs: JSON.stringify(timeline),
            durationMs: Date.now() - startTime,
            errorMessage: "Outside Meta 24-hour Messenger messaging window",
          },
        });
        return {
          executionId: execution.id,
          platform: "FACEBOOK",
          status: "UNSUPPORTED",
          mode: input.mode,
          workflowName: workflow.name,
          triggerType,
          durationMs: Date.now() - startTime,
          timeline,
          generatedMessage: messageText,
          responsePayload: { error: "Outside 24-hour Messenger window" },
          errorMessage: "Outside Meta 24-hour Messenger messaging window",
        };
      }
    }
    recordStep("POLICY_VALIDATION", "SUCCESS", "Passed Messenger 24-hour messaging window validation");
  }

  let responsePayload: Record<string, unknown> = {};
  let executionStatus: "SUCCESS" | "FAILED" = "SUCCESS";
  let errorMessage: string | undefined;
  let handoverTriggered = false;
  let createdMessageLogId: string | null = null;

  if (input.mode === "MOCK") {
    if (actionConfig.type === "HUMAN_HANDOVER") {
      handoverTriggered = true;
      recordStep(
        "HANDOVER_MOCK",
        "SUCCESS",
        "Simulated passing Messenger thread control to human agent receiver.",
        {
          mode: "MOCK_SIMULATION",
          targetAppId: actionConfig.handoverTargetAppId || FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
          optionalNotice: messageText || null,
        }
      );
    } else if (effectiveAction.dmEnabled && messageText) {
      recordStep(
        "DISPATCH_MOCK",
        "SUCCESS",
        triggerType === "FACEBOOK_COMMENT"
          ? "Simulated Messenger private reply to Facebook comment. No live call made."
          : "Simulated Messenger auto-reply delivery. No live call made.",
        {
          mode: "MOCK_SIMULATION",
          recipient: triggerType === "FACEBOOK_COMMENT" ? input.event.commentId : input.event.senderId,
          networkRequest: false,
        }
      );
    }

    if (triggerType === "FACEBOOK_COMMENT" && effectiveAction.publicReplyEnabled && publicReplyText) {
      recordStep("PUBLIC_COMMENT_REPLY_MOCK", "SUCCESS", `Simulated FB public reply: ${publicReplyText}`, {
        message: publicReplyText,
      });
    }

    responsePayload = {
      platform: "FACEBOOK",
      mode: "MOCK",
      status: "SUCCESS",
      workflow: workflow.name,
      triggerType,
      actionType: actionConfig.type,
      handoverTriggered,
      message: messageText || undefined,
      publicReply:
        triggerType === "FACEBOOK_COMMENT"
          ? effectiveAction.publicReplyEnabled && publicReplyText
            ? { status: "SIMULATED", message: publicReplyText }
            : { status: "DISABLED" }
          : undefined,
      networkRequest: false,
      simulatedAt: new Date().toISOString(),
    };
  } else {
    // LIVE MODE dispatch via Facebook Graph API
    const apiVersion = getFacebookGraphApiVersion();
    let fbPage = workflow.facebookPage;

    if (!fbPage || !fbPage.isActive) {
      if (input.facebookPageRecordId) {
        fbPage = await prisma.facebookPage.findFirst({
          where: {
            id: input.facebookPageRecordId,
            workspaceId: input.workspaceId,
            isActive: true,
          },
        });
      } else if (input.event.pageId && isValidFacebookPageId(input.event.pageId)) {
        fbPage = await prisma.facebookPage.findFirst({
          where: {
            workspaceId: input.workspaceId,
            pageId: input.event.pageId,
            isActive: true,
          },
        });
      } else {
        fbPage = await prisma.facebookPage.findFirst({
          where: { workspaceId: input.workspaceId, isActive: true },
          orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
        });
      }
    }

    const failLive = (
      category: string,
      message: string,
      troubleshooting: string
    ) => {
      executionStatus = "FAILED";
      errorMessage = message;
      recordStep("DISPATCH_LIVE", "FAILED", message, {
        category,
        troubleshooting,
        networkRequest: false,
      });
      responsePayload = {
        platform: "FACEBOOK",
        mode: "LIVE",
        status: "FAILED",
        category,
        error: message,
        troubleshooting,
        networkRequest: false,
      };
    };

    if (!isValidFacebookPageId(input.event.pageId) || isMockOrDemoIdentifier(input.event.pageId)) {
      failLive(
        "INVALID_LIVE_INPUT",
        `Mock or invalid Facebook Page ID ("${input.event.pageId}") rejected in LIVE mode.`,
        "Connect a genuine Facebook Page (e.g. 871646052938222) and test with real Page events or switch to MOCK mode."
      );
    } else if (
      triggerType === "FACEBOOK_COMMENT" &&
      (!input.event.commentId ||
        !isValidFacebookResourceId(input.event.commentId) ||
        isMockOrDemoIdentifier(input.event.commentId))
    ) {
      failLive(
        "INVALID_LIVE_INPUT",
        `Mock or invalid Facebook Comment ID ("${input.event.commentId || ""}") rejected in LIVE mode.`,
        "Provide a genuine numeric Facebook comment ID from a Page comment webhook or switch to MOCK mode."
      );
    } else if (
      triggerType !== "FACEBOOK_COMMENT" &&
      (!input.event.senderId ||
        !isValidFacebookResourceId(input.event.senderId) ||
        isMockOrDemoIdentifier(input.event.senderId))
    ) {
      failLive(
        "INVALID_LIVE_INPUT",
        `Mock or invalid Messenger sender PSID ("${input.event.senderId || ""}") rejected in LIVE mode.`,
        "Use a real Messenger user PSID from an incoming webhook event or run in MOCK mode."
      );
    } else if (!fbPage || !fbPage.isActive) {
      failLive(
        "NO_CONNECTED_PAGE",
        "No active connected Facebook Page found for LIVE mode execution.",
        "Connect your Facebook Page (roadfacing.com) in Integrations > Facebook Pages."
      );
    } else if (
      fbPage.healthStatus === "EXPIRED" ||
      (fbPage.tokenExpiresAt && new Date(fbPage.tokenExpiresAt).getTime() <= Date.now())
    ) {
      failLive(
        "EXPIRED_TOKEN",
        "Facebook Page Access Token has expired. Reconnect or refresh your Page connection.",
        "Open Integrations > Facebook Pages and reconnect via Facebook OAuth."
      );
    } else if (fbPage.healthStatus !== "HEALTHY") {
      failLive(
        "UNHEALTHY_PAGE",
        `Connected Facebook Page (${fbPage.pageName}) status is ${fbPage.healthStatus}. Verify permissions before dispatching LIVE replies.`,
        "Open Integrations > Facebook Pages and click Verify & Refresh."
      );
    } else {
      const scopes = (fbPage.scopes || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      if (
        (triggerType !== "FACEBOOK_COMMENT" || effectiveAction.dmEnabled) &&
        scopes.length > 0 &&
        !scopes.includes("pages_messaging")
      ) {
        failLive(
          "MISSING_PERMISSIONS",
          "Missing pages_messaging permission on the connected Facebook Page token.",
          "Reconnect the Page with pages_messaging permission granted."
        );
      } else {
        try {
          const decryptedToken = decryptFacebookPageToken(fbPage);
          responsePayload = {
            platform: "FACEBOOK",
            mode: "LIVE",
            status: "SUCCESS",
            pageId: fbPage.pageId,
            pageName: fbPage.pageName,
            triggerType,
            actionType: actionConfig.type,
          };

          if (actionConfig.type === "HUMAN_HANDOVER") {
            if (messageText) {
              const noticeRes = await sendMessengerMessage(
                fbPage.pageId,
                input.event.senderId,
                messageText,
                decryptedToken
              );
              responsePayload.handoverMessageId = noticeRes.message_id;
            }

            await passMessengerThreadControl(
              fbPage.pageId,
              input.event.senderId,
              actionConfig.handoverTargetAppId || FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
              decryptedToken,
              actionConfig.handoverNote || "Handed over by Asrii Automate workflow"
            );

            handoverTriggered = true;
            responsePayload.handoverTriggered = true;

            await prisma.messengerConversation
              .upsert({
                where: {
                  workspaceId_pageId_senderPsid: {
                    workspaceId: input.workspaceId,
                    pageId: fbPage.pageId,
                    senderPsid: input.event.senderId,
                  },
                },
                update: {
                  handedOverToHuman: true,
                  handoverReason: actionConfig.handoverNote || `Workflow: ${workflow.name}`,
                  handedOverAt: new Date(),
                },
                create: {
                  workspaceId: input.workspaceId,
                  pageId: fbPage.pageId,
                  senderPsid: input.event.senderId,
                  senderName: input.event.senderName,
                  handedOverToHuman: true,
                  handoverReason: actionConfig.handoverNote || `Workflow: ${workflow.name}`,
                  handedOverAt: new Date(),
                },
              })
              .catch(() => {});

            recordStep(
              "DISPATCH_LIVE",
              "SUCCESS",
              "Passed Messenger thread control to human agent receiver via Facebook Graph API",
              {
                pageId: fbPage.pageId,
                targetAppId: actionConfig.handoverTargetAppId || FACEBOOK_DEFAULT_PAGE_INBOX_APP_ID,
                apiVersion,
              }
            );
          } else if (triggerType === "FACEBOOK_COMMENT") {
            if (effectiveAction.dmEnabled && input.event.commentId) {
              const privRes = await sendFacebookCommentPrivateReply(
                fbPage.pageId,
                input.event.commentId,
                messageText,
                decryptedToken
              );
              responsePayload.metaMessageId = privRes.message_id;
              responsePayload.recipientId = privRes.recipient_id;

              const log = await prisma.messageLog.create({
                data: {
                  workspaceId: input.workspaceId,
                  platform: "FACEBOOK",
                  facebookPageId: fbPage.id,
                  recipientId: privRes.recipient_id,
                  commentId: input.event.commentId,
                  messageType: "FACEBOOK_PRIVATE_REPLY",
                  messageContent: messageText,
                  metaMessageId: privRes.message_id,
                  status: "SENT",
                },
              });
              createdMessageLogId = log.id;
              recordStep(
                "DISPATCH_LIVE",
                "SUCCESS",
                "Dispatched private Messenger reply to Facebook comment",
                { metaMessageId: privRes.message_id, apiVersion }
              );
            }

            if (effectiveAction.publicReplyEnabled && publicReplyText && input.event.commentId) {
              try {
                const pubRes = await sendFacebookPublicCommentReply(
                  input.event.commentId,
                  publicReplyText,
                  decryptedToken
                );
                responsePayload.publicReply = {
                  status: "SUCCESS",
                  commentId: pubRes.id,
                  message: publicReplyText,
                };
                recordStep("PUBLIC_COMMENT_REPLY", "SUCCESS", `Posted FB reply: ${publicReplyText}`, {
                  commentId: pubRes.id,
                });
              } catch (pubErr) {
                if (!effectiveAction.dmEnabled) throw pubErr;
                const pubClass =
                  typeof pubErr === "object" && pubErr !== null && "title" in pubErr
                    ? (pubErr as ClassifiedMetaError)
                    : classifyMetaError(pubErr);
                responsePayload.publicReply = {
                  status: "FAILED",
                  error: `${pubClass.title}: ${pubClass.description}`,
                };
                recordStep(
                  "PUBLIC_COMMENT_REPLY",
                  "WARNING",
                  `Private reply sent, but public Facebook comment reply failed: ${pubClass.description}`,
                  { category: pubClass.category, rawCode: pubClass.rawCode }
                );
              }
            }
          } else {
            // Standard Messenger reply (MESSENGER_MESSAGE / MESSENGER_WELCOME / MESSENGER_POSTBACK / MESSENGER_DEFAULT)
            const msgRes = await sendMessengerMessage(
              fbPage.pageId,
              input.event.senderId,
              messageText,
              decryptedToken
            );
            responsePayload.metaMessageId = msgRes.message_id;
            responsePayload.recipientId = msgRes.recipient_id;

            const logType =
              triggerType === "MESSENGER_WELCOME"
                ? "MESSENGER_WELCOME"
                : triggerType === "MESSENGER_DEFAULT"
                ? "MESSENGER_DEFAULT"
                : "MESSENGER_REPLY";

            const log = await prisma.messageLog.create({
              data: {
                workspaceId: input.workspaceId,
                platform: "FACEBOOK",
                facebookPageId: fbPage.id,
                recipientId: msgRes.recipient_id,
                messageType: logType,
                messageContent: messageText,
                metaMessageId: msgRes.message_id,
                status: "SENT",
              },
            });
            createdMessageLogId = log.id;

            recordStep(
              "DISPATCH_LIVE",
              "SUCCESS",
              `Messenger reply sent via Facebook Graph API ${apiVersion}`,
              {
                pageId: fbPage.pageId,
                metaMessageId: msgRes.message_id,
                messageType: logType,
              }
            );
          }
        } catch (err) {
          executionStatus = "FAILED";
          const classified: ClassifiedMetaError =
            typeof err === "object" && err !== null && "title" in err && "category" in err
              ? (err as ClassifiedMetaError)
              : classifyMetaError(err);

          errorMessage = `${classified.title}: ${classified.description}`;

          if (
            (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") &&
            fbPage.id &&
            typeof prisma.facebookPage?.update === "function"
          ) {
            await prisma.facebookPage
              .update({
                where: { id: fbPage.id },
                data: { healthStatus: classified.category === "EXPIRED_TOKEN" ? "EXPIRED" : "REVOKED" },
              })
              .catch(() => {});
          }

          recordStep("DISPATCH_LIVE", "FAILED", errorMessage, {
            classifiedError: {
              category: classified.category,
              title: classified.title,
              description: classified.description,
              troubleshooting: classified.troubleshooting,
              rawCode: classified.rawCode,
              rawSubcode: classified.rawSubcode,
              fbtraceId: classified.fbtraceId,
              isRetryable: classified.isRetryable,
            },
          });

          responsePayload = {
            platform: "FACEBOOK",
            mode: "LIVE",
            status: "FAILED",
            category: classified.category,
            error: errorMessage,
            troubleshooting: classified.troubleshooting,
            rawCode: classified.rawCode,
            rawSubcode: classified.rawSubcode,
            fbtraceId: classified.fbtraceId,
            retryable: classified.isRetryable,
          };
        }
      }
    }
  }

  const durationMs = Date.now() - startTime;

  const execution = await prisma.workflowExecution.create({
    data: {
      workflowId: workflow.id,
      platform: "FACEBOOK",
      triggerEventId: input.event.eventId || `fb_${Date.now()}`,
      status: executionStatus,
      mode: input.mode,
      inputPayload: JSON.stringify({
        pageId: input.event.pageId,
        postId: input.event.postId,
        commentId: input.event.commentId,
        senderId: input.event.senderId,
        username: input.event.senderName,
        text: input.event.text,
        kind: input.event.kind,
      }),
      executionLogs: JSON.stringify(timeline),
      durationMs,
      errorMessage,
    },
  });

  if (createdMessageLogId) {
    await prisma.messageLog
      .update({
        where: { id: createdMessageLogId },
        data: { workflowExecutionId: execution.id },
      })
      .catch(() => {});
  }

  return {
    executionId: execution.id,
    platform: "FACEBOOK",
    status: executionStatus,
    mode: input.mode,
    workflowName: workflow.name,
    triggerType,
    durationMs,
    timeline,
    generatedMessage: effectiveAction.dmEnabled && messageText ? messageText : undefined,
    generatedPublicReply: publicReplyText,
    handoverTriggered,
    responsePayload,
    errorMessage,
  };
}
