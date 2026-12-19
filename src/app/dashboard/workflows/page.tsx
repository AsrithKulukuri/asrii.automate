"use client";

import React, { Suspense, useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  GitBranch,
  Plus,
  Search,
  Zap,
  Trash2,
  Edit,
  MessageSquare,
  MessagesSquare,
  UserCheck,
} from "lucide-react";
import { usePlatform } from "@/components/providers/PlatformProvider";
import { InstagramIcon } from "@/components/icons/InstagramIcon";
import { FacebookIcon } from "@/components/icons/FacebookIcon";

interface WorkflowItem {
  id: string;
  platform?: "INSTAGRAM" | "FACEBOOK";
  name: string;
  description?: string;
  isActive: boolean;
  triggerConfig: string;
  conditionConfig: string;
  actionConfig: string;
  facebookPage?: {
    id: string;
    pageId: string;
    pageName: string;
  } | null;
  connectedAccount?: {
    id: string;
    igUsername: string;
  } | null;
  createdAt: string;
  updatedAt: string;
  _count?: {
    executions: number;
  };
}

function getFacebookTriggerBadge(triggerType?: string, actionType?: string) {
  if (actionType === "HUMAN_HANDOVER") return { label: "Human Handover", variant: "warning" as const };
  switch (triggerType) {
    case "MESSENGER_WELCOME":
      return { label: "Welcome Message", variant: "live" as const };
    case "MESSENGER_DEFAULT":
      return { label: "Default Fallback", variant: "neutral" as const };
    case "MESSENGER_POSTBACK":
      return { label: "Postback Flow", variant: "mock" as const };
    case "FACEBOOK_COMMENT":
      return { label: "FB Page Comment", variant: "success" as const };
    case "MESSENGER_MESSAGE":
    default:
      return { label: "Messenger Auto-Reply", variant: "mock" as const };
  }
}

function WorkflowsContent() {
  const { platform } = usePlatform();
  const searchParams = useSearchParams();
  const focusParam = searchParams.get("focus")?.toLowerCase() || "";

  const isFacebook = platform === "FACEBOOK";

  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState<"ALL" | "ACTIVE" | "PAUSED">("ALL");

  useEffect(() => {
    let ignore = false;
    async function loadWorkflows() {
      try {
        const res = await fetch(`/api/workflows?platform=${platform}`);
        const data = await res.json();
        if (!ignore && data.workflows) {
          setWorkflows(data.workflows);
        }
      } catch {
        if (!ignore) setWorkflows([]);
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }
    loadWorkflows();
    return () => {
      ignore = true;
    };
  }, [platform]);

  const toggleActive = async (workflow: WorkflowItem) => {
    try {
      const res = await fetch(`/api/workflows/${workflow.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !workflow.isActive }),
      });
      if (res.ok) {
        setWorkflows((prev) =>
          prev.map((w) => (w.id === workflow.id ? { ...w, isActive: !w.isActive } : w))
        );
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Are you sure you want to delete this workflow?")) return;
    try {
      const res = await fetch(`/api/workflows/${id}`, { method: "DELETE" });
      if (res.ok) {
        setWorkflows((prev) => prev.filter((w) => w.id !== id));
      }
    } catch (e) {
      console.error(e);
    }
  };

  const filteredWorkflows = workflows.filter((w) => {
    if ((w.platform || "INSTAGRAM") !== platform) return false;
    if (filterStatus === "ACTIVE" && !w.isActive) return false;
    if (filterStatus === "PAUSED" && w.isActive) return false;

    if (focusParam) {
      let trigType = "";
      let actType = "";
      let dmEnabled = true;
      let pubEnabled = true;
      try {
        trigType = (JSON.parse(w.triggerConfig) as { type?: string }).type || "";
      } catch {
        // ignore
      }
      try {
        const parsedAction = JSON.parse(w.actionConfig) as {
          type?: string;
          dmEnabled?: boolean;
          publicReplyEnabled?: boolean;
        };
        actType = parsedAction.type || "";
        dmEnabled = parsedAction.dmEnabled !== false;
        pubEnabled = parsedAction.publicReplyEnabled !== false;
      } catch {
        // ignore
      }

      if (isFacebook) {
        if (focusParam === "comment" && trigType !== "FACEBOOK_COMMENT") return false;
        if (focusParam === "messenger" && trigType === "FACEBOOK_COMMENT") return false;
      } else {
        if (focusParam === "comment" && !pubEnabled) return false;
        if (focusParam === "dm" && !dmEnabled && actType !== "PRIVATE_REPLY") return false;
      }
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        w.name.toLowerCase().includes(q) ||
        (w.description && w.description.toLowerCase().includes(q)) ||
        w.conditionConfig.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const heading = isFacebook
    ? focusParam === "comment"
      ? "Facebook Comment Automation"
      : focusParam === "messenger"
      ? "Facebook Messenger Automation"
      : "Facebook Automation Workflows"
    : focusParam === "comment"
    ? "Instagram Comment Automation"
    : focusParam === "dm"
    ? "Instagram DM Automation"
    : "Instagram Automation Workflows";

  return (
    <div className="space-y-8 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            {isFacebook ? (
              <FacebookIcon className="w-5 h-5 text-[#60A5FA]" />
            ) : (
              <InstagramIcon className="w-5 h-5 text-[#F472B6]" />
            )}
            <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">{heading}</h1>
          </div>
          <p className="text-sm text-[#A3A3A3] mt-1">
            {isFacebook
              ? "Build isolated Messenger auto-replies, keyword triggers, Welcome flows, Human Handover, and Page comment bots."
              : "Build and manage Instagram comment-triggered DM and public comment reply workflows."}
          </p>
        </div>
        <Link href={`/dashboard/workflows/new?platform=${platform}`}>
          <Button size="sm" variant="primary" leftIcon={<Plus className="w-3.5 h-3.5" />}>
            {isFacebook ? "New Facebook Workflow" : "New Instagram Workflow"}
          </Button>
        </Link>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#737373] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search workflows by name or keyword..."
            className="w-full pl-9 pr-4 py-2 rounded-lg bg-[#111111] border border-[#222222] text-xs text-[#F5F5F5] placeholder-[#737373] focus:outline-none focus:border-[#F5F5F5]"
          />
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-[#111111] border border-[#222222] rounded-lg text-xs">
          {(["ALL", "ACTIVE", "PAUSED"] as const).map((status) => (
            <button
              key={status}
              onClick={() => setFilterStatus(status)}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                filterStatus === status
                  ? "bg-[#222222] text-[#F5F5F5]"
                  : "text-[#737373] hover:text-[#A3A3A3]"
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Workflows List */}
      <div className="space-y-4">
        {isLoading ? (
          <div className="p-12 text-center text-xs text-[#737373] animate-shimmer">
            Loading {isFacebook ? "Facebook" : "Instagram"} workflows...
          </div>
        ) : filteredWorkflows.length === 0 ? (
          <Card className="p-12 text-center">
            <GitBranch className="w-10 h-10 text-[#404040] mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-[#F5F5F5]">
              No {isFacebook ? "Facebook" : "Instagram"} workflows found
            </h3>
            <p className="text-xs text-[#737373] mt-1 max-w-sm mx-auto">
              {isFacebook
                ? "Create a Facebook Messenger keyword responder, Welcome flow, Fallback reply, or Page comment bot."
                : "Create an Instagram workflow to automatically reply to comments asking about pricing, links, or info."}
            </p>
            <div className="mt-4">
              <Link href={`/dashboard/workflows/new?platform=${platform}`}>
                <Button size="sm" variant="primary" leftIcon={<Plus className="w-3.5 h-3.5" />}>
                  Create First {isFacebook ? "Facebook" : "Instagram"} Workflow
                </Button>
              </Link>
            </div>
          </Card>
        ) : (
          filteredWorkflows.map((workflow) => {
            let triggerConfig: {
              type?: string;
              postId?: string | null;
              postIds?: string[];
              postbackPayload?: string;
            } = {};
            let conditionConfig: {
              matchType?: string;
              keywords?: string[];
              caseSensitive?: boolean;
              postId?: string | null;
              postIds?: string[];
              conversationFilter?: string;
              postRules?: Array<{ postId: string; enabled?: boolean }>;
            } = {};
            let actionConfig: {
              type?: string;
              dmEnabled?: boolean;
              template?: string;
              publicReplyEnabled?: boolean;
              publicReplyTemplate?: string;
              publicReplyTemplates?: string[];
            } = {};
            try {
              triggerConfig = JSON.parse(workflow.triggerConfig);
            } catch {
              // fallback
            }
            try {
              conditionConfig = JSON.parse(workflow.conditionConfig);
            } catch {
              // fallback
            }
            try {
              actionConfig = JSON.parse(workflow.actionConfig);
            } catch {
              // fallback
            }

            const targetPostIds = Array.from(
              new Set(
                [
                  ...(triggerConfig.postIds || []),
                  ...(conditionConfig.postIds || []),
                  ...(triggerConfig.postId ? [triggerConfig.postId] : []),
                  ...(conditionConfig.postId ? [conditionConfig.postId] : []),
                ].filter(Boolean)
              )
            );
            const customRuleCount = (conditionConfig.postRules || []).filter(
              (r) => r && r.enabled !== false
            ).length;
            const dmEnabled = actionConfig.dmEnabled !== false;
            const publicReplyEnabled = actionConfig.publicReplyEnabled !== false;
            const publicPreview =
              actionConfig.publicReplyTemplates?.[0] ||
              actionConfig.publicReplyTemplate ||
              "Done! Sent you a DM 📩";

            const fbTriggerBadge = getFacebookTriggerBadge(
              triggerConfig.type,
              actionConfig.type
            );

            return (
              <Card key={workflow.id} className="p-5 hover:border-[#333333] transition-colors">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-sm font-semibold text-[#F5F5F5]">{workflow.name}</h2>
                      <button
                        onClick={() => toggleActive(workflow)}
                        className="cursor-pointer"
                        title={workflow.isActive ? "Click to Pause" : "Click to Activate"}
                      >
                        <Badge variant={workflow.isActive ? "success" : "neutral"}>
                          {workflow.isActive ? "Active" : "Paused"}
                        </Badge>
                      </button>

                      {isFacebook ? (
                        <>
                          <Badge variant={fbTriggerBadge.variant} size="sm">
                            {fbTriggerBadge.label}
                          </Badge>
                          {workflow.facebookPage && (
                            <Badge variant="neutral" size="sm">
                              {workflow.facebookPage.pageName}
                            </Badge>
                          )}
                          {triggerConfig.type === "FACEBOOK_COMMENT" && dmEnabled && (
                            <Badge variant="live" size="sm">Messenger Private Reply</Badge>
                          )}
                          {triggerConfig.type === "FACEBOOK_COMMENT" && publicReplyEnabled && (
                            <Badge variant="mock" size="sm">Public Comment</Badge>
                          )}
                          {triggerConfig.type === "FACEBOOK_COMMENT" && customRuleCount > 0 && (
                            <Badge variant="success" size="sm">
                              {customRuleCount} Custom Rule{customRuleCount > 1 ? "s" : ""}
                            </Badge>
                          )}
                        </>
                      ) : (
                        <>
                          {dmEnabled && <Badge variant="live" size="sm">DM Reply</Badge>}
                          {publicReplyEnabled && <Badge variant="mock" size="sm">Comment Reply</Badge>}
                          {customRuleCount > 0 && (
                            <Badge variant="success" size="sm">
                              {customRuleCount} Custom Post Rule{customRuleCount > 1 ? "s" : ""}
                            </Badge>
                          )}
                        </>
                      )}
                    </div>

                    {workflow.description && (
                      <p className="text-xs text-[#A3A3A3] line-clamp-1">{workflow.description}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                      <div className="flex items-center gap-1.5 text-xs text-[#737373]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#525252]" />
                        {isFacebook && triggerConfig.type !== "FACEBOOK_COMMENT" ? (
                          <span>
                            Trigger: {triggerConfig.type || "MESSENGER_MESSAGE"}
                            {triggerConfig.postbackPayload
                              ? ` (${triggerConfig.postbackPayload})`
                              : ""}
                            {conditionConfig.conversationFilter &&
                            conditionConfig.conversationFilter !== "ANY"
                              ? ` • ${conditionConfig.conversationFilter}`
                              : ""}
                          </span>
                        ) : (
                          <span>
                            Target:{" "}
                            {targetPostIds.length === 0
                              ? "All Posts & Reels"
                              : `${targetPostIds.length} Selected Post / Reel${
                                  targetPostIds.length > 1 ? "s" : ""
                                }`}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-[#A3A3A3] font-mono text-[11px]">
                        <span>Match:</span>
                        <span className="text-[#F5F5F5]">
                          {conditionConfig.matchType || "CONTAINS_ANY"}
                        </span>
                        {conditionConfig.caseSensitive && (
                          <span className="text-[#F59E0B]">(Aa)</span>
                        )}
                        {conditionConfig.keywords && conditionConfig.keywords.length > 0 && (
                          <span className="text-[#737373]">
                            [{conditionConfig.keywords.slice(0, 4).join(", ")}
                            {conditionConfig.keywords.length > 4 ? "..." : ""}]
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1 pt-1">
                      {actionConfig.type === "HUMAN_HANDOVER" ? (
                        <div className="text-[11px] text-[#FBBF24] flex items-center gap-1.5">
                          <UserCheck className="w-3 h-3 shrink-0" />
                          <span>
                            Passes Messenger thread control to human inbox
                            {actionConfig.template ? ` — "${actionConfig.template}"` : ""}
                          </span>
                        </div>
                      ) : (
                        dmEnabled &&
                        actionConfig.template && (
                          <div className="text-[11px] text-[#737373] flex items-center gap-1.5">
                            {isFacebook ? (
                              <MessagesSquare className="w-3 h-3 text-[#60A5FA] shrink-0" />
                            ) : (
                              <span className="font-mono text-[#34D399] shrink-0">DM:</span>
                            )}
                            <span className="truncate max-w-lg italic">
                              &quot;{actionConfig.template}&quot;
                            </span>
                          </div>
                        )
                      )}
                      {publicReplyEnabled &&
                        (!isFacebook || triggerConfig.type === "FACEBOOK_COMMENT") && (
                          <div className="text-[11px] text-[#737373] flex items-center gap-1.5">
                            <MessageSquare className="w-3 h-3 text-[#60A5FA] shrink-0" />
                            <span className="truncate max-w-lg italic">
                              &quot;{publicPreview}&quot;
                            </span>
                          </div>
                        )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 lg:pt-0 border-t lg:border-t-0 border-[#1F1F1F]">
                    <Link href={`/dashboard/playground?workflowId=${workflow.id}`}>
                      <Button size="sm" variant="outline" leftIcon={<Zap className="w-3.5 h-3.5" />}>
                        Test
                      </Button>
                    </Link>
                    <Link href={`/dashboard/workflows/${workflow.id}`}>
                      <Button size="sm" variant="secondary" leftIcon={<Edit className="w-3.5 h-3.5" />}>
                        Edit
                      </Button>
                    </Link>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(workflow.id)}
                      title="Delete workflow"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#EF4444]" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function WorkflowsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-[#737373]">Loading workflows...</div>}>
      <WorkflowsContent />
    </Suspense>
  );
}
