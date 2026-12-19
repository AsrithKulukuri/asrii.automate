import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  SEED_WEBHOOK_EVENT_ID,
  SIMULATED_DEMO_IG_USER_ID,
  getMetaApiVersion,
  isAppSecretConfigured,
  isWebhookVerifyTokenConfigured,
} from "@/lib/meta/config";
import {
  getFacebookGraphApiVersion,
  isFacebookAppSecretConfigured,
  isFacebookVerifyTokenConfigured,
} from "@/lib/meta/facebook/config";
import {
  DashboardOverviewClient,
  type OverviewAccount,
  type OverviewFacebookPage,
  type PlatformOverviewMetrics,
} from "@/components/dashboard/DashboardOverviewClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
  const igApiVersion = getMetaApiVersion();
  const fbApiVersion = getFacebookGraphApiVersion();

  const igWebhookConfigReady = isWebhookVerifyTokenConfigured() && isAppSecretConfigured();
  const fbWebhookConfigReady =
    isFacebookVerifyTokenConfigured() && isFacebookAppSecretConfigured();

  let igAccount: OverviewAccount | null = null;
  let fbPages: OverviewFacebookPage[] = [];

  let igMetrics: PlatformOverviewMetrics = {
    totalWorkflows: 0,
    activeWorkflows: 0,
    totalExecutions: 0,
    sentReplies: 0,
    realWebhookEventsCount: 0,
    recentExecutions: [],
  };

  let fbMetrics: PlatformOverviewMetrics = {
    totalWorkflows: 0,
    activeWorkflows: 0,
    totalExecutions: 0,
    sentReplies: 0,
    realWebhookEventsCount: 0,
    handoverActiveCount: 0,
    recentExecutions: [],
  };

  try {
    const [
      connectedIg,
      connectedFbPages,
      igTotalWf,
      igActiveWf,
      igTotalExec,
      igRecentExecs,
      igSentReplies,
      igWebhookCount,
      fbTotalWf,
      fbActiveWf,
      fbTotalExec,
      fbRecentExecs,
      fbSentReplies,
      fbWebhookCount,
      fbHandoverCount,
    ] = await Promise.all([
      prisma.connectedAccount.findFirst({
        where: {
          workspaceId: user.workspaceId,
          isActive: true,
          igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
        },
        select: {
          id: true,
          igUserId: true,
          igUsername: true,
          healthStatus: true,
          isDeveloperToken: true,
        },
      }),
      prisma.facebookPage.findMany({
        where: { workspaceId: user.workspaceId, isActive: true },
        orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
        select: {
          id: true,
          pageId: true,
          pageName: true,
          pageCategory: true,
          healthStatus: true,
          isDeveloperToken: true,
          isDefault: true,
          webhookSubscribed: true,
        },
      }),
      prisma.workflow.count({ where: { workspaceId: user.workspaceId, platform: "INSTAGRAM" } }),
      prisma.workflow.count({
        where: { workspaceId: user.workspaceId, platform: "INSTAGRAM", isActive: true },
      }),
      prisma.workflowExecution.count({
        where: { platform: "INSTAGRAM", workflow: { workspaceId: user.workspaceId } },
      }),
      prisma.workflowExecution.findMany({
        where: { platform: "INSTAGRAM", workflow: { workspaceId: user.workspaceId } },
        orderBy: { createdAt: "desc" },
        take: 5,
        include: { workflow: { select: { name: true } } },
      }),
      prisma.messageLog.count({
        where: { workspaceId: user.workspaceId, platform: "INSTAGRAM", status: "SENT" },
      }),
      prisma.webhookEvent.count({
        where: {
          workspaceId: user.workspaceId,
          platform: "INSTAGRAM",
          eventId: { not: SEED_WEBHOOK_EVENT_ID },
        },
      }),
      prisma.workflow.count({ where: { workspaceId: user.workspaceId, platform: "FACEBOOK" } }),
      prisma.workflow.count({
        where: { workspaceId: user.workspaceId, platform: "FACEBOOK", isActive: true },
      }),
      prisma.workflowExecution.count({
        where: { platform: "FACEBOOK", workflow: { workspaceId: user.workspaceId } },
      }),
      prisma.workflowExecution.findMany({
        where: { platform: "FACEBOOK", workflow: { workspaceId: user.workspaceId } },
        orderBy: { createdAt: "desc" },
        take: 5,
        include: { workflow: { select: { name: true } } },
      }),
      prisma.messageLog.count({
        where: { workspaceId: user.workspaceId, platform: "FACEBOOK", status: "SENT" },
      }),
      prisma.webhookEvent.count({
        where: { workspaceId: user.workspaceId, platform: "FACEBOOK" },
      }),
      prisma.messengerConversation.count({
        where: { workspaceId: user.workspaceId, handedOverToHuman: true },
      }),
    ]);

    igAccount = connectedIg;
    fbPages = connectedFbPages;

    igMetrics = {
      totalWorkflows: igTotalWf,
      activeWorkflows: igActiveWf,
      totalExecutions: igTotalExec,
      sentReplies: igSentReplies,
      realWebhookEventsCount: igWebhookCount,
      recentExecutions: igRecentExecs.map((e) => ({
        id: e.id,
        workflowId: e.workflowId,
        status: e.status,
        mode: e.mode,
        inputPayload: e.inputPayload,
        durationMs: e.durationMs,
        createdAt: e.createdAt.toISOString(),
        workflowName: e.workflow?.name || "Deleted Workflow",
      })),
    };

    fbMetrics = {
      totalWorkflows: fbTotalWf,
      activeWorkflows: fbActiveWf,
      totalExecutions: fbTotalExec,
      sentReplies: fbSentReplies,
      realWebhookEventsCount: fbWebhookCount,
      handoverActiveCount: fbHandoverCount,
      recentExecutions: fbRecentExecs.map((e) => ({
        id: e.id,
        workflowId: e.workflowId,
        status: e.status,
        mode: e.mode,
        inputPayload: e.inputPayload,
        durationMs: e.durationMs,
        createdAt: e.createdAt.toISOString(),
        workflowName: e.workflow?.name || "Deleted Workflow",
      })),
    };
  } catch (dbErr) {
    console.warn("[DashboardPage] DB query notice:", (dbErr as Error).message);
    if (user.isDemo) {
      igMetrics = {
        totalWorkflows: 2,
        activeWorkflows: 2,
        totalExecutions: 2,
        sentReplies: 2,
        realWebhookEventsCount: 0,
        recentExecutions: [
          {
            id: "exec_seed_1",
            workflowId: "wf_demo_price_inquiry",
            status: "SUCCESS",
            mode: "MOCK",
            inputPayload: JSON.stringify({
              username: "sarah_creator",
              text: "What is the price of this SaaS?",
            }),
            durationMs: 14,
            createdAt: new Date().toISOString(),
            workflowName: "Price Inquiry Auto-Reply",
          },
          {
            id: "exec_seed_2",
            workflowId: "wf_demo_vip_access",
            status: "SUCCESS",
            mode: "MOCK",
            inputPayload: JSON.stringify({
              username: "alex_founder",
              text: "Can I get VIP early access?",
            }),
            durationMs: 9,
            createdAt: new Date().toISOString(),
            workflowName: "VIP Early Access Invite",
          },
        ],
      };
    }
  }

  return (
    <DashboardOverviewClient
      igApiVersion={igApiVersion}
      fbApiVersion={fbApiVersion}
      igWebhookConfigReady={igWebhookConfigReady}
      fbWebhookConfigReady={fbWebhookConfigReady}
      igAccount={igAccount}
      fbPages={fbPages}
      igMetrics={igMetrics}
      fbMetrics={fbMetrics}
    />
  );
}
