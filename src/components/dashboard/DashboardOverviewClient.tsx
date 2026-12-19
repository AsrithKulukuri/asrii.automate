"use client";

import React from "react";
import Link from "next/link";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  GitBranch,
  Activity,
  MessageSquare,
  MessagesSquare,
  ArrowUpRight,
  Plus,
  Zap,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { InstagramIcon } from "@/components/icons/InstagramIcon";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import { usePlatform } from "@/components/providers/PlatformProvider";

export interface OverviewAccount {
  id?: string;
  igUserId?: string;
  igUsername: string;
  healthStatus: string;
  isDeveloperToken: boolean;
}

export interface OverviewFacebookPage {
  id: string;
  pageId: string;
  pageName: string;
  pageCategory?: string | null;
  healthStatus: string;
  isDeveloperToken: boolean;
  isDefault: boolean;
  webhookSubscribed: boolean;
}

export interface OverviewExecution {
  id: string;
  workflowId: string;
  status: string;
  mode: string;
  inputPayload: string;
  durationMs: number;
  createdAt: string;
  workflowName: string;
}

export interface PlatformOverviewMetrics {
  totalWorkflows: number;
  activeWorkflows: number;
  totalExecutions: number;
  sentReplies: number;
  realWebhookEventsCount: number;
  handoverActiveCount?: number;
  recentExecutions: OverviewExecution[];
}

export function DashboardOverviewClient({
  igApiVersion,
  fbApiVersion,
  igWebhookConfigReady,
  fbWebhookConfigReady,
  igAccount,
  fbPages,
  igMetrics,
  fbMetrics,
}: {
  igApiVersion: string;
  fbApiVersion: string;
  igWebhookConfigReady: boolean;
  fbWebhookConfigReady: boolean;
  igAccount: OverviewAccount | null;
  fbPages: OverviewFacebookPage[];
  igMetrics: PlatformOverviewMetrics;
  fbMetrics: PlatformOverviewMetrics;
}) {
  const { platform } = usePlatform();
  const isFacebook = platform === "FACEBOOK";

  const activeFbPage = fbPages.find((p) => p.isDefault) || fbPages[0] || null;
  const activeMetrics = isFacebook ? fbMetrics : igMetrics;
  const webhookConfigReady = isFacebook ? fbWebhookConfigReady : igWebhookConfigReady;
  const apiVersion = isFacebook ? fbApiVersion : igApiVersion;

  const webhookStatusLabel = !webhookConfigReady
    ? "Setup Needed"
    : activeMetrics.realWebhookEventsCount > 0
    ? "Receiving"
    : "Configured";

  const webhookStatusDesc = !webhookConfigReady
    ? isFacebook
      ? "Missing FACEBOOK_VERIFY_TOKEN or app secret"
      : "Missing META_VERIFY_TOKEN or app secret"
    : activeMetrics.realWebhookEventsCount > 0
    ? `${activeMetrics.realWebhookEventsCount} signed events ingested`
    : `Graph API ${apiVersion} • awaiting events`;

  const metricsCards = isFacebook
    ? [
        {
          title: "Active FB Workflows",
          value: `${fbMetrics.activeWorkflows} / ${fbMetrics.totalWorkflows}`,
          icon: GitBranch,
          desc: "Messenger & Page comments",
        },
        {
          title: "Total Executions",
          value: fbMetrics.totalExecutions.toLocaleString(),
          icon: Activity,
          desc: "Simulated & live runs",
        },
        {
          title: "Messages & Replies",
          value: fbMetrics.sentReplies.toLocaleString(),
          icon: MessagesSquare,
          desc: "24h Messenger & 7d Private",
        },
        {
          title: "Webhook Status",
          value: webhookStatusLabel,
          icon: Zap,
          desc: webhookStatusDesc,
        },
        {
          title: "Human Handovers",
          value: String(fbMetrics.handoverActiveCount || 0),
          icon: ShieldCheck,
          desc: "Active agent threads",
        },
      ]
    : [
        {
          title: "Active Workflows",
          value: `${igMetrics.activeWorkflows} / ${igMetrics.totalWorkflows}`,
          icon: GitBranch,
          desc: "Live automation rules",
        },
        {
          title: "Total Executions",
          value: igMetrics.totalExecutions.toLocaleString(),
          icon: Activity,
          desc: "Simulated & live runs",
        },
        {
          title: "Private Replies Sent",
          value: igMetrics.sentReplies.toLocaleString(),
          icon: MessageSquare,
          desc: "Within 7-day Meta window",
        },
        {
          title: "Webhook Status",
          value: webhookStatusLabel,
          icon: Zap,
          desc: webhookStatusDesc,
        },
        {
          title: "Token Encryption",
          value: "AES-256-GCM",
          icon: ShieldCheck,
          desc: "Authenticated vault",
        },
      ];

  return (
    <div className="space-y-8 max-w-7xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">
              {isFacebook ? "Facebook Messenger & Page Overview" : "Instagram Automation Overview"}
            </h1>
            <Badge variant={isFacebook ? "mock" : "live"} size="sm">
              {isFacebook ? "FACEBOOK" : "INSTAGRAM"}
            </Badge>
          </div>
          <p className="text-sm text-[#A3A3A3] mt-1">
            {isFacebook
              ? "Monitor Facebook Page Messenger auto-replies, keyword bots, human handovers, and Page comment workflows."
              : "Monitor official Meta Instagram automations, execution metrics, and webhook activity."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/workflows/new">
            <Button size="sm" variant="primary" leftIcon={<Plus className="w-3.5 h-3.5" />}>
              {isFacebook ? "New Facebook Workflow" : "Create Workflow"}
            </Button>
          </Link>
          <Link href="/dashboard/playground">
            <Button size="sm" variant="secondary" leftIcon={<Zap className="w-3.5 h-3.5" />}>
              Open Playground
            </Button>
          </Link>
        </div>
      </div>

      {/* Platform Connection Card */}
      {isFacebook ? (
        <Card elevated className="border-[#262626]">
          <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-[#0F172A] border border-[#1E3A8A] flex items-center justify-center text-[#60A5FA]">
                <FacebookIcon className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-base font-semibold text-[#F5F5F5]">
                    {activeFbPage ? activeFbPage.pageName : "No Facebook Page Connected"}
                  </h2>
                  {activeFbPage ? (
                    <Badge
                      variant={activeFbPage.healthStatus === "HEALTHY" ? "success" : "warning"}
                    >
                      <ShieldCheck className="w-3 h-3 mr-0.5" /> {activeFbPage.healthStatus}
                    </Badge>
                  ) : (
                    <Badge variant="warning">Connection Required</Badge>
                  )}
                  {fbPages.length > 1 && (
                    <Badge variant="neutral">{fbPages.length} Pages Connected</Badge>
                  )}
                  {activeFbPage?.isDeveloperToken && (
                    <Badge variant="mock">DEV PAGE TOKEN</Badge>
                  )}
                </div>
                <p className="text-xs text-[#A3A3A3] mt-1">
                  {activeFbPage
                    ? `Page ID: ${activeFbPage.pageId} • Graph API ${apiVersion} • Webhook ${
                        activeFbPage.webhookSubscribed ? "Subscribed" : "Pending"
                      } • AES-256 Encrypted Token`
                    : "Connect your Facebook Page (e.g. roadfacing.com, Page ID 871646052938222) to automate Messenger & Page comments."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Link href="/dashboard/connect?platform=facebook">
                <Button size="sm" variant={activeFbPage ? "outline" : "primary"}>
                  {activeFbPage ? "Manage Facebook Pages" : "Connect Facebook Page"}
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      ) : (
        <Card elevated className="border-[#262626]">
          <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-[#1A1A1A] border border-[#2E2E2E] flex items-center justify-center text-[#F472B6]">
                <InstagramIcon className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-semibold text-[#F5F5F5]">
                    {igAccount ? `@${igAccount.igUsername}` : "No Instagram Account Connected"}
                  </h2>
                  {igAccount ? (
                    <Badge variant={igAccount.healthStatus === "HEALTHY" ? "success" : "warning"}>
                      <ShieldCheck className="w-3 h-3 mr-0.5" /> {igAccount.healthStatus}
                    </Badge>
                  ) : (
                    <Badge variant="warning">Connection Required</Badge>
                  )}
                  {igAccount?.isDeveloperToken && <Badge variant="mock">DEV TOKEN</Badge>}
                </div>
                <p className="text-xs text-[#A3A3A3] mt-1">
                  {igAccount
                    ? `Connected ID: ${igAccount.igUserId} • Graph API ${apiVersion} • AES-256 Encrypted Token`
                    : "Connect an Instagram Professional account to receive comment webhooks and send permitted private replies."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Link href="/dashboard/connect?platform=instagram">
                <Button size="sm" variant={igAccount ? "outline" : "primary"}>
                  {igAccount ? "Manage Connection" : "Connect Account"}
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      )}

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        {metricsCards.map((metric) => {
          const Icon = metric.icon;
          return (
            <Card key={metric.title} className="p-4">
              <div className="flex items-center justify-between text-[#737373] mb-3">
                <span className="text-xs font-medium text-[#A3A3A3]">{metric.title}</span>
                <Icon className="w-4 h-4 text-[#737373]" />
              </div>
              <div className="text-2xl font-bold text-[#F5F5F5] tracking-tight font-mono">
                {metric.value}
              </div>
              <div className="text-[11px] text-[#737373] mt-1">{metric.desc}</div>
            </Card>
          );
        })}
      </div>

      {/* Recent Executions Stream */}
      <Card>
        <CardHeader>
          <div>
            <h2 className="text-sm font-semibold text-[#F5F5F5]">
              {isFacebook ? "Recent Facebook Execution Activity" : "Recent Instagram Execution Activity"}
            </h2>
            <p className="text-xs text-[#737373] mt-0.5">
              {isFacebook
                ? "Latest Messenger messages, postbacks, Page comments, and handover evaluations."
                : "Latest trigger evaluations, keyword matching, and private replies."}
            </p>
          </div>
          <Link
            href="/dashboard/activity"
            className="text-xs text-[#A3A3A3] hover:text-[#F5F5F5] flex items-center gap-1"
          >
            View All Logs <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </CardHeader>
        <div className="divide-y divide-[#1F1F1F]">
          {activeMetrics.recentExecutions.length === 0 ? (
            <div className="p-8 text-center">
              <Clock className="w-8 h-8 text-[#404040] mx-auto mb-2" />
              <div className="text-xs text-[#A3A3A3]">
                No {isFacebook ? "Facebook" : "Instagram"} executions recorded yet.
              </div>
              <p className="text-[11px] text-[#737373] mt-1 max-w-sm mx-auto">
                {isFacebook
                  ? "Create a Facebook Messenger or Page Comment workflow, then test it in the Playground."
                  : "Trigger a simulated comment event in the Testing Playground to see execution steps here."}
              </p>
              <div className="mt-4">
                <Link href="/dashboard/playground">
                  <Button size="sm" variant="secondary">
                    Launch Playground
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            activeMetrics.recentExecutions.map((exec) => {
              let payload: { username?: string; senderName?: string; text?: string } = {};
              try {
                payload = JSON.parse(exec.inputPayload);
              } catch {
                // fallback
              }

              return (
                <div
                  key={exec.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#141414] transition-colors"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <Badge
                      variant={
                        exec.status === "SUCCESS"
                          ? "success"
                          : exec.status === "SKIPPED"
                          ? "neutral"
                          : "danger"
                      }
                    >
                      {exec.status}
                    </Badge>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[#F5F5F5]">
                          {exec.workflowName}
                        </span>
                        <span className="text-[#404040]">•</span>
                        <span className="text-xs text-[#A3A3A3] font-mono">
                          {isFacebook
                            ? payload.username || payload.senderName || "messenger_user"
                            : `@${payload.username || "commenter"}`}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#737373] mt-0.5 truncate max-w-md">
                        &quot;{payload.text || "Event payload"}&quot;
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs text-[#737373] font-mono">
                    <Badge variant={exec.mode === "LIVE" ? "live" : "mock"}>{exec.mode}</Badge>
                    <span>{exec.durationMs}ms</span>
                    <span>{new Date(exec.createdAt).toLocaleTimeString()}</span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </Card>
    </div>
  );
}
