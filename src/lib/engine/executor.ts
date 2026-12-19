import { prisma } from "../db";
import { decryptToken } from "../crypto";
import {
  ActionConfig,
  ConditionConfig,
  evaluateCommentCondition,
  pickPublicReplyMessage,
  renderMessageTemplate,
  resolveEffectiveAction,
} from "./matcher";
import { sendPrivateReply, sendCommentReply } from "../meta/api";
import { classifyMetaError, type ClassifiedMetaError } from "../meta/errors";
import {
  SIMULATED_DEMO_IG_USER_ID,
  getMetaApiVersion,
  hasCommentsPermission,
  hasMessagingPermission,
  isLiveMetaEnabled,
  isMockOrDemoIdentifier,
  isValidMetaResourceId,
} from "../meta/config";

export interface ExecutionStepLog {
  step: string;
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "WARNING" | "INFO";
  durationMs: number;
  description: string;
  details?: Record<string, unknown>;
}

export interface ExecuteWorkflowInput {
  workflowId: string;
  workspaceId: string;
  mode: "MOCK" | "LIVE";
  event: {
    eventId?: string;
    postId: string;
    commentId: string;
    username: string;
    text: string;
    createdTime?: number; // Epoch timestamp ms
  };
  connectedAccountId?: string;
}

export interface ExecutionResult {
  executionId: string;
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "UNSUPPORTED";
  mode: "MOCK" | "LIVE";
  workflowName: string;
  durationMs: number;
  timeline: ExecutionStepLog[];
  generatedMessage?: string;
  generatedPublicReply?: string;
  responsePayload: Record<string, unknown>;
  errorMessage?: string;
}

export async function executeWorkflow(input: ExecuteWorkflowInput): Promise<ExecutionResult> {
  if (input.mode === "LIVE" && !isLiveMetaEnabled()) {
    throw new Error("Live dispatch is disabled for local testing. Use MOCK mode.");
  }
  const startTime = Date.now();
  const timeline: ExecutionStepLog[] = [];

  function recordStep(
    step: string,
    status: "SUCCESS" | "FAILED" | "SKIPPED" | "WARNING" | "INFO",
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

  // Step 1: Input event received & normalized
  recordStep(
    "INPUT_RECEIVED",
    "SUCCESS",
    input.mode === "LIVE"
      ? "Live Meta event received and normalized"
      : "Simulated event received and validated",
    {
      mode: input.mode,
      postId: input.event.postId,
      commentId: input.event.commentId,
      username: input.event.username,
      commentPreview: input.event.text.slice(0, 40),
    }
  );

  // Step 2: Fetch workflow from database
  const workflow = await prisma.workflow.findUnique({
    where: { id: input.workflowId },
    include: { connectedAccount: true },
  });

  if (!workflow || workflow.workspaceId !== input.workspaceId) {
    recordStep("WORKFLOW_NOT_FOUND", "FAILED", `Workflow with ID ${input.workflowId} not found in database`);
    return {
      executionId: "exec_err_" + Date.now(),
      status: "FAILED",
      mode: input.mode,
      workflowName: "Unknown",
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { error: "Workflow not found" },
      errorMessage: "Workflow not found",
    };
  }

  if ((workflow as { platform?: string }).platform === "FACEBOOK") {
    recordStep(
      "PLATFORM_ISOLATION_GUARD",
      "FAILED",
      "Cross-platform isolation blocked execution: FACEBOOK workflow cannot be triggered by an Instagram event."
    );
    return {
      executionId: "exec_iso_" + Date.now(),
      status: "FAILED",
      mode: input.mode,
      workflowName: workflow.name,
      durationMs: Date.now() - startTime,
      timeline,
      responsePayload: { error: "Cross-platform isolation violation (FACEBOOK workflow)" },
      errorMessage: "FACEBOOK workflow cannot execute from Instagram event",
    };
  }

  recordStep("WORKFLOW_LOADED", "SUCCESS", `Loaded workflow "${workflow.name}"`, {
    isActive: workflow.isActive,
    workspaceId: workflow.workspaceId,
  });
  console.info("[Executor] Workflow loaded", {
    workflowId: workflow.id,
    workspaceId: workflow.workspaceId,
    mode: input.mode,
    isActive: workflow.isActive,
  });

  // Step 3: Check active status
  if (!workflow.isActive) {
    recordStep("WORKFLOW_INACTIVE", "SKIPPED", "Workflow is currently paused/inactive. Execution skipped.");
    const durationMs = Date.now() - startTime;
    return {
      executionId: "exec_skipped_" + Date.now(),
      status: "SKIPPED",
      mode: input.mode,
      workflowName: workflow.name,
      durationMs,
      timeline,
      responsePayload: { reason: "Workflow is inactive" },
    };
  }

  // Parse JSON configs
  let triggerConfig: { type?: string; postId?: string | null; postIds?: string[] } = {};
  let conditionConfig: ConditionConfig = { matchType: "CONTAINS_ANY" };
  let actionConfig: ActionConfig = {
    type: "PRIVATE_REPLY",
    dmEnabled: true,
    template: "Hey {{username}}! Thanks for your comment.",
    publicReplyEnabled: true,
  };

  try {
    triggerConfig = JSON.parse(workflow.triggerConfig);
  } catch {
    // fallback default
  }

  try {
    conditionConfig = JSON.parse(workflow.conditionConfig);
  } catch {
    // fallback default
  }

  try {
    actionConfig = JSON.parse(workflow.actionConfig);
  } catch {
    // fallback default
  }

  // Step 4: Condition Matching (including multi-post scope & per-post custom rules)
  const matchResult = evaluateCommentCondition(
    input.event.text,
    input.event.postId,
    conditionConfig,
    triggerConfig.postId,
    triggerConfig.postIds
  );

  if (!matchResult.matched) {
    recordStep("CONDITION_EVALUATED", "SKIPPED", `Condition not met: ${matchResult.reason}`, {
      matchType: conditionConfig.matchType,
      reason: matchResult.reason,
      matchedPostRuleId: matchResult.matchedPostRuleId,
    });
    console.info("[Executor] Keyword/condition skipped", {
      workflowId: workflow.id,
      matched: false,
      matchType: conditionConfig.matchType,
      reason: matchResult.reason,
    });

    const durationMs = Date.now() - startTime;

    const execution = await prisma.workflowExecution.create({
      data: {
        workflowId: workflow.id,
        triggerEventId: input.event.eventId || `evt_${input.event.commentId}`,
        status: "SKIPPED",
        mode: input.mode,
        inputPayload: JSON.stringify({
          postId: input.event.postId,
          commentId: input.event.commentId,
          username: input.event.username,
          text: input.event.text,
        }),
        executionLogs: JSON.stringify(timeline),
        durationMs,
      },
    });

    return {
      executionId: execution.id,
      status: "SKIPPED",
      mode: input.mode,
      workflowName: workflow.name,
      durationMs,
      timeline,
      responsePayload: {
        matched: false,
        reason: matchResult.reason,
      },
    };
  }

  recordStep("CONDITION_MATCHED", "SUCCESS", `Condition matched: ${matchResult.reason}`, {
    matchedKeyword: matchResult.matchedKeyword,
    matchType: conditionConfig.matchType,
    matchedPostRuleId: matchResult.matchedPostRuleId,
  });
  console.info("[Executor] Keyword/condition matched", {
    workflowId: workflow.id,
    matched: true,
    matchType: conditionConfig.matchType,
    matchedKeyword: matchResult.matchedKeyword || null,
    matchedPostRuleId: matchResult.matchedPostRuleId || null,
  });

  // Resolve effective DM & Public Comment Reply configuration (per-post rule or workflow defaults)
  const effectiveAction = resolveEffectiveAction(
    input.event.postId,
    conditionConfig,
    actionConfig
  );

  // Step 5: Compose DM & Public Comment Replies
  let messageText = "";
  if (effectiveAction.dmEnabled) {
    messageText = renderMessageTemplate(effectiveAction.dmTemplate, {
      username: input.event.username,
      comment: input.event.text,
    });

    if (messageText.length > 1000) {
      recordStep(
        "MESSAGE_TRUNCATED",
        "WARNING",
        `Message length (${messageText.length}) exceeds Meta 1,000 character limit. Safely truncated to comply with API standards.`,
        {
          originalLength: messageText.length,
          truncatedLength: 1000,
        }
      );
      messageText = messageText.slice(0, 997) + "...";
    }

    recordStep("MESSAGE_COMPOSED", "SUCCESS", "Generated private DM reply from template", {
      characterCount: messageText.length,
      renderedPreview: messageText.slice(0, 60) + (messageText.length > 60 ? "..." : ""),
      usingPostRuleId: effectiveAction.usingPostRuleId,
    });
    console.info("[Executor] Message composed", {
      workflowId: workflow.id,
      characterCount: messageText.length,
      actionType: actionConfig.type,
      usingPostRuleId: effectiveAction.usingPostRuleId || null,
    });
  } else {
    recordStep("MESSAGE_COMPOSED", "INFO", "Private DM disabled; public comment reply only mode", {
      dmEnabled: false,
      publicReplyEnabled: effectiveAction.publicReplyEnabled,
    });
  }

  const publicReplyText = effectiveAction.publicReplyEnabled
    ? pickPublicReplyMessage(effectiveAction.publicReplyTemplates, undefined, {
        username: input.event.username,
        comment: input.event.text,
      })
    : undefined;

  // Step 6: Policy Validation (Meta Rules) when Private DM is enabled
  if (effectiveAction.dmEnabled) {
    if (input.event.createdTime) {
      const ageInDays = (Date.now() - input.event.createdTime) / (1000 * 60 * 60 * 24);
      if (ageInDays > 7) {
        recordStep(
          "POLICY_CHECK",
          "FAILED",
          "Meta Policy Violation: Comment was created more than 7 days ago. Private replies outside 7-day window are prohibited.",
          {
            commentAgeDays: ageInDays.toFixed(1),
            maxAllowedDays: 7,
          }
        );

        const durationMs = Date.now() - startTime;
        const execution = await prisma.workflowExecution.create({
          data: {
            workflowId: workflow.id,
            triggerEventId: input.event.eventId || `evt_${input.event.commentId}`,
            status: "UNSUPPORTED",
            mode: input.mode,
            inputPayload: JSON.stringify(input.event),
            executionLogs: JSON.stringify(timeline),
            durationMs,
            errorMessage: "Comment is older than 7 days (Meta private reply window expired)",
          },
        });

        return {
          executionId: execution.id,
          status: "UNSUPPORTED",
          mode: input.mode,
          workflowName: workflow.name,
          durationMs,
          timeline,
          generatedMessage: messageText,
          generatedPublicReply: publicReplyText,
          responsePayload: {
            error: "Outside 7-day window",
            metaCode: 2534022,
          },
          errorMessage: "Comment is older than 7 days",
        };
      }
    }

    const existingReply = await prisma.messageLog.findFirst({
      where: {
        workspaceId: input.workspaceId,
        commentId: input.event.commentId,
        status: "SENT",
      },
    });

    if (existingReply) {
      recordStep(
        "POLICY_CHECK",
        "FAILED",
        "Meta Policy Violation: Comment has already received a private reply. Meta strictly allows 1 private reply per comment.",
        {
          existingReplyId: existingReply.metaMessageId || existingReply.id,
          sentAt: existingReply.sentAt,
        }
      );

      const durationMs = Date.now() - startTime;
      const execution = await prisma.workflowExecution.create({
        data: {
          workflowId: workflow.id,
          triggerEventId: input.event.eventId || `evt_${input.event.commentId}`,
          status: "UNSUPPORTED",
          mode: input.mode,
          inputPayload: JSON.stringify(input.event),
          executionLogs: JSON.stringify(timeline),
          durationMs,
          errorMessage: "Comment has already received a private reply (#10900)",
        },
      });

      return {
        executionId: execution.id,
        status: "UNSUPPORTED",
        mode: input.mode,
        workflowName: workflow.name,
        durationMs,
        timeline,
        generatedMessage: messageText,
        generatedPublicReply: publicReplyText,
        responsePayload: {
          error: "Comment already replied to",
          metaCode: 10900,
        },
        errorMessage: "Comment has already received a private reply",
      };
    }

    recordStep(
      "POLICY_VALIDATION",
      "SUCCESS",
      "Passed Meta Private Reply rules (within 7-day window, no duplicate reply detected)"
    );
  }

  // Step 7: Action Execution (MOCK vs LIVE)
  let responsePayload: Record<string, unknown> = {};
  let executionStatus: "SUCCESS" | "FAILED" = "SUCCESS";
  let errorMessage: string | undefined;
  let createdMessageLogId: string | null = null;

  if (input.mode === "MOCK") {
    if (effectiveAction.dmEnabled) {
      recordStep(
        "DISPATCH_MOCK",
        "SUCCESS",
        "Simulated private reply delivery. No live network call made to Meta Graph API.",
        {
          mode: "MOCK_SIMULATION",
          simulatedRecipient: input.event.commentId,
          networkRequest: false,
          usingPostRuleId: effectiveAction.usingPostRuleId,
        }
      );
    } else {
      recordStep("DISPATCH_MOCK", "SKIPPED", "Private DM disabled in workflow configuration");
    }

    if (effectiveAction.publicReplyEnabled && publicReplyText) {
      recordStep("PUBLIC_COMMENT_REPLY_MOCK", "SUCCESS", `Simulated public reply: ${publicReplyText}`, {
        message: publicReplyText,
      });
    } else {
      recordStep("PUBLIC_COMMENT_REPLY_MOCK", "SKIPPED", "Public comment reply disabled in workflow configuration");
    }

    responsePayload = {
      publicReply:
        effectiveAction.publicReplyEnabled && publicReplyText
          ? { status: "SIMULATED", message: publicReplyText }
          : { status: "DISABLED" },
      mode: "MOCK",
      status: "SUCCESS",
      workflow: workflow.name,
      matched: true,
      usingPostRuleId: effectiveAction.usingPostRuleId,
      action: effectiveAction.dmEnabled ? "PRIVATE_REPLY_SIMULATION" : "PUBLIC_COMMENT_SIMULATION",
      recipient: {
        comment_id: input.event.commentId,
        username: input.event.username,
      },
      message: effectiveAction.dmEnabled ? messageText : undefined,
      networkRequest: false,
      simulatedAt: new Date().toISOString(),
    };
  } else {
    // LIVE MODE: Strict validation and Meta Graph API dispatch
    const apiVersion = getMetaApiVersion();
    let account = workflow.connectedAccount;

    if (
      (!account || account.igUserId === SIMULATED_DEMO_IG_USER_ID || !account.isActive) &&
      typeof prisma.connectedAccount?.findFirst === "function"
    ) {
      if (input.connectedAccountId) {
        account = await prisma.connectedAccount.findFirst({
          where: {
            id: input.connectedAccountId,
            workspaceId: input.workspaceId,
            isActive: true,
            igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
          },
        });
      } else {
        account = await prisma.connectedAccount.findFirst({
          where: {
            workspaceId: input.workspaceId,
            isActive: true,
            igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
          },
          orderBy: { updatedAt: "desc" },
        });
      }
    }

    const failLiveValidation = (
      category: string,
      message: string,
      troubleshooting: string,
      extraDetails: Record<string, unknown> = {}
    ) => {
      executionStatus = "FAILED";
      errorMessage = message;
      recordStep("DISPATCH_LIVE", "FAILED", message, {
        category,
        troubleshooting,
        networkRequest: false,
        ...extraDetails,
      });
      responsePayload = {
        mode: "LIVE",
        status: "FAILED",
        category,
        error: message,
        troubleshooting,
        networkRequest: false,
      };
    };

    const scopeList =
      account && typeof account.scopes === "string"
        ? account.scopes
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

    if (
      isMockOrDemoIdentifier(input.event.commentId) ||
      !isValidMetaResourceId(input.event.commentId)
    ) {
      failLiveValidation(
        "INVALID_LIVE_INPUT",
        `Mock or invalid Comment ID ("${input.event.commentId}") rejected in LIVE mode. Genuine numeric Meta Comment ID is required.`,
        "Switch to MOCK mode for demonstration IDs, or trigger LIVE mode using a real Instagram comment ID from a webhook event."
      );
    } else if (
      isMockOrDemoIdentifier(input.event.postId) ||
      !isValidMetaResourceId(input.event.postId)
    ) {
      failLiveValidation(
        "INVALID_LIVE_INPUT",
        `Mock or invalid Post ID ("${input.event.postId}") rejected in LIVE mode. Genuine numeric Meta Media/Post ID is required.`,
        "Provide a real numeric Instagram Post/Reel ID or switch to MOCK mode for sandbox tests."
      );
    } else if (!account || !account.isActive || account.igUserId === SIMULATED_DEMO_IG_USER_ID) {
      failLiveValidation(
        "NO_CONNECTED_ACCOUNT",
        "No active real Instagram Professional account connected to this workspace for LIVE mode.",
        "Connect an Instagram Professional account in Connect Meta before running LIVE automation."
      );
    } else if (!isValidMetaResourceId(account.igUserId)) {
      failLiveValidation(
        "INVALID_ACCOUNT_ID",
        `Connected Instagram Account ID ("${account.igUserId}") is not a valid Meta Instagram Professional ID.`,
        "Reconnect your Instagram account via Connect Meta so the verified Professional Account ID is saved."
      );
    } else if (
      account.healthStatus === "EXPIRED" ||
      (account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() <= Date.now())
    ) {
      failLiveValidation(
        "EXPIRED_TOKEN",
        "Meta Access Token Expired: Reconnect or refresh your Instagram account token before dispatching LIVE replies.",
        "Open Connect Meta and refresh your token or reconnect the account."
      );
    } else if (account.healthStatus === "REVOKED" || account.healthStatus !== "HEALTHY") {
      failLiveValidation(
        "UNHEALTHY_ACCOUNT",
        `Connected Instagram account (@${account.igUsername}) has health status ${account.healthStatus}. Verify permissions and reconnect if needed.`,
        "Open Connect Meta and click Verify Permissions & Refresh."
      );
    } else if (
      effectiveAction.dmEnabled &&
      scopeList.length > 0 &&
      !hasMessagingPermission(scopeList)
    ) {
      failLiveValidation(
        "MISSING_PERMISSIONS",
        "Missing Meta API Permissions: Connected account lacks instagram_business_manage_messages / instagram_manage_messages permission.",
        "Regenerate your Meta token with messaging permissions granted and reconnect the account."
      );
    } else if (
      !effectiveAction.dmEnabled &&
      effectiveAction.publicReplyEnabled &&
      scopeList.length > 0 &&
      !hasCommentsPermission(scopeList)
    ) {
      failLiveValidation(
        "MISSING_PERMISSIONS",
        "Missing Meta API Permissions: Connected account lacks instagram_business_manage_comments / instagram_manage_comments permission.",
        "Regenerate your Meta token with comment management permissions granted and reconnect the account."
      );
    } else {
      try {
        const decryptedToken = decryptToken(
          account.encryptedAccessToken,
          account.iv,
          account.authTag
        );

        responsePayload = {
          mode: "LIVE",
          status: "SUCCESS",
          accountUsername: account.igUsername,
          usingPostRuleId: effectiveAction.usingPostRuleId,
        };

        if (effectiveAction.dmEnabled) {
          recordStep(
            "DISPATCH_LIVE",
            "INFO",
            `Dispatching live private reply via Meta Graph API ${apiVersion}...`,
            {
              igUserId: account.igUserId,
              igUsername: account.igUsername,
              commentId: input.event.commentId,
              usingPostRuleId: effectiveAction.usingPostRuleId,
            }
          );
          console.info("[Executor] Meta API dispatch", {
            workflowId: workflow.id,
            igUserId: account.igUserId,
            commentId: input.event.commentId,
            apiVersion,
          });

          const metaResponse = await sendPrivateReply(
            account.igUserId,
            input.event.commentId,
            messageText,
            decryptedToken
          );

          recordStep("DISPATCH_LIVE", "SUCCESS", "Meta Graph API confirmed message delivery", {
            recipientId: metaResponse.recipient_id,
            metaMessageId: metaResponse.message_id,
          });
          console.info("[Executor] Meta API response success", {
            workflowId: workflow.id,
            igUserId: account.igUserId,
            commentId: input.event.commentId,
            metaMessageId: metaResponse.message_id,
          });

          responsePayload.metaMessageId = metaResponse.message_id;
          responsePayload.recipientId = metaResponse.recipient_id;

          const messageLog = await prisma.messageLog.create({
            data: {
              workspaceId: input.workspaceId,
              workflowExecutionId: undefined,
              recipientId: metaResponse.recipient_id,
              commentId: input.event.commentId,
              messageType: "PRIVATE_REPLY",
              messageContent: messageText,
              metaMessageId: metaResponse.message_id,
              status: "SENT",
            },
          });
          createdMessageLogId = messageLog.id;
        } else {
          recordStep("DISPATCH_LIVE", "SKIPPED", "Private DM disabled in workflow configuration");
        }

        // Public Comment Reply (either after DM success, or standalone if DM is disabled)
        if (effectiveAction.publicReplyEnabled && publicReplyText) {
          try {
            const publicReply = await sendCommentReply(
              input.event.commentId,
              publicReplyText,
              decryptedToken
            );
            responsePayload.publicReply = {
              status: "SUCCESS",
              commentId: publicReply.id,
              message: publicReplyText,
            };
            recordStep("PUBLIC_COMMENT_REPLY", "SUCCESS", `Posted: ${publicReplyText}`, {
              commentId: publicReply.id,
              message: publicReplyText,
            });
          } catch (pubErr: unknown) {
            const pubClassified =
              typeof pubErr === "object" && pubErr !== null && "title" in pubErr
                ? (pubErr as ClassifiedMetaError)
                : classifyMetaError(pubErr);

            // If DM was disabled and public reply was the sole action, treat public reply failure as FAILED
            if (!effectiveAction.dmEnabled) {
              throw pubErr;
            }

            responsePayload.publicReply = {
              status: "FAILED",
              error: `${pubClassified.title}: ${pubClassified.description}`,
            };
            recordStep(
              "PUBLIC_COMMENT_REPLY",
              "WARNING",
              "DM sent, but the public comment reply failed. Check Instagram comment permissions and restrictions.",
              {
                category: pubClassified.category,
                rawCode: pubClassified.rawCode,
                rawSubcode: pubClassified.rawSubcode,
              }
            );
          }
        } else {
          responsePayload.publicReply = { status: "DISABLED" };
          recordStep("PUBLIC_COMMENT_REPLY", "SKIPPED", "Public comment reply disabled in workflow configuration");
        }
      } catch (err: unknown) {
        executionStatus = "FAILED";
        const classified: ClassifiedMetaError =
          typeof err === "object" && err !== null && "title" in err && "category" in err
            ? (err as ClassifiedMetaError)
            : classifyMetaError(err);

        errorMessage = `${classified.title}: ${classified.description}`;
        console.error("[Executor] Meta API response failure", {
          workflowId: workflow.id,
          igUserId: account.igUserId,
          commentId: input.event.commentId,
          category: classified.category,
          rawCode: classified.rawCode,
          rawSubcode: classified.rawSubcode,
          fbtraceId: classified.fbtraceId,
        });

        if (
          (classified.category === "EXPIRED_TOKEN" || classified.category === "INVALID_TOKEN") &&
          account.id &&
          typeof prisma.connectedAccount?.update === "function"
        ) {
          const newHealth = classified.category === "EXPIRED_TOKEN" ? "EXPIRED" : "REVOKED";
          await prisma.connectedAccount
            .update({
              where: { id: account.id },
              data: { healthStatus: newHealth },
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

  const durationMs = Date.now() - startTime;

  const execution = await prisma.workflowExecution.create({
    data: {
      workflowId: workflow.id,
      triggerEventId: input.event.eventId || `evt_${input.event.commentId}`,
      status: executionStatus,
      mode: input.mode,
      inputPayload: JSON.stringify({
        postId: input.event.postId,
        commentId: input.event.commentId,
        username: input.event.username,
        text: input.event.text,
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
    status: executionStatus,
    mode: input.mode,
    workflowName: workflow.name,
    durationMs,
    timeline,
    generatedMessage: effectiveAction.dmEnabled ? messageText : undefined,
    generatedPublicReply: publicReplyText,
    responsePayload,
    errorMessage,
  };
}
