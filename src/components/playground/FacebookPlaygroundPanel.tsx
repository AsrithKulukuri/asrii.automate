"use client";

import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardHeader, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { JsonViewer } from "@/components/ui/JsonViewer";
import { Modal } from "@/components/ui/Modal";
import {
  Play,
  Clock,
  Terminal,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import type { FacebookCommentItem, FacebookPostItem } from "@/lib/meta/facebook/types";

interface FbWorkflowOption {
  id: string;
  name: string;
  isActive: boolean;
  triggerConfig: string;
}

interface StepLog {
  step: string;
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "WARNING" | "INFO";
  durationMs: number;
  description: string;
  details?: Record<string, unknown>;
}

interface FbTestResult {
  executionId: string;
  platform: "FACEBOOK";
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "UNSUPPORTED";
  mode: "MOCK" | "LIVE";
  workflowName: string;
  triggerType: string;
  durationMs: number;
  timeline: StepLog[];
  generatedMessage?: string;
  generatedPublicReply?: string;
  handoverTriggered?: boolean;
  responsePayload: Record<string, unknown>;
  errorMessage?: string;
}

interface FbPagesState {
  connected: boolean;
  activePage: {
    id: string;
    pageId: string;
    pageName: string;
    healthStatus: string;
  } | null;
  capabilities?: {
    liveFacebookEnabled: boolean;
    apiVersion: string;
  };
}

function isMockDemoString(value: string): boolean {
  const trimmed = value.trim();
  return (
    !trimmed ||
    /^(fb_)?(post|comment|psid)_(demo|sample|mock|test)/i.test(trimmed) ||
    /(^|_)(demo|mock|sample|placeholder)(_|$)/i.test(trimmed)
  );
}

export function FacebookPlaygroundPanel() {
  const searchParams = useSearchParams();
  const initialWorkflowId = searchParams.get("workflowId");

  const [workflows, setWorkflows] = useState<FbWorkflowOption[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(initialWorkflowId || "");
  const [mode, setMode] = useState<"MOCK" | "LIVE">("MOCK");
  const [isConfirmLiveModalOpen, setIsConfirmLiveModalOpen] = useState(false);
  const [fbState, setFbState] = useState<FbPagesState | null>(null);

  // Event simulator fields
  const [eventKind, setEventKind] = useState<
    "MESSAGE_RECEIVED" | "POSTBACK_RECEIVED" | "PAGE_COMMENT_RECEIVED"
  >("MESSAGE_RECEIVED");
  const [pageId, setPageId] = useState("871646052938222");
  const [senderId, setSenderId] = useState("psid_demo_1001");
  const [senderName, setSenderName] = useState("Alex Customer");
  const [messageText, setMessageText] = useState("What is the price and booking timing?");
  const [postbackPayload, setPostbackPayload] = useState("GET_STARTED");
  const [isFirstMessage, setIsFirstMessage] = useState(true);
  const [postId, setPostId] = useState("fb_post_demo_001");
  const [commentId, setCommentId] = useState("fb_comment_demo_1001");

  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<FbTestResult | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({});

  // Real FB Posts & Comments loader
  const [loadedPosts, setLoadedPosts] = useState<FacebookPostItem[]>([]);
  const [loadedComments, setLoadedComments] = useState<FacebookCommentItem[]>([]);
  const [isLoadingPosts, setIsLoadingPosts] = useState(false);
  const [isLoadingComments, setIsLoadingComments] = useState(false);

  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const [wfRes, pgRes] = await Promise.all([
          fetch("/api/workflows?platform=FACEBOOK"),
          fetch("/api/meta/facebook/pages"),
        ]);
        const wfData = await wfRes.json();
        const pgData = await pgRes.json();
        if (!ignore) {
          setFbState(pgData);
          if (pgData.activePage?.pageId) {
            setPageId(pgData.activePage.pageId);
          }
          if (Array.isArray(wfData.workflows) && wfData.workflows.length > 0) {
            setWorkflows(wfData.workflows);
            if (!initialWorkflowId) {
              setSelectedWorkflowId(wfData.workflows[0].id);
            }
          }
        }
      } catch (e) {
        console.error(e);
      }
    }
    load();
    return () => {
      ignore = true;
    };
  }, [initialWorkflowId]);

  const applyKeywordExample = (type: "PRICE" | "BOOKING" | "LOCATION" | "HUMAN" | "WELCOME") => {
    if (type === "WELCOME") {
      setEventKind("POSTBACK_RECEIVED");
      setPostbackPayload("GET_STARTED");
      setMessageText("Get Started");
      setIsFirstMessage(true);
      return;
    }
    if (eventKind === "POSTBACK_RECEIVED") setEventKind("MESSAGE_RECEIVED");
    if (type === "PRICE") setMessageText("Hi! What is your price and current offers?");
    if (type === "BOOKING") setMessageText("Can I get booking details and open timing?");
    if (type === "LOCATION") setMessageText("Where is your location and contact number?");
    if (type === "HUMAN") setMessageText("Can I talk to a human agent please?");
  };

  const handleModeChange = (nextMode: "MOCK" | "LIVE") => {
    setError(null);
    setResult(null);
    if (nextMode === "LIVE") {
      setIsConfirmLiveModalOpen(true);
    } else {
      setMode("MOCK");
      if (!senderId.trim()) setSenderId("psid_demo_1001");
      if (!postId.trim()) setPostId("fb_post_demo_001");
      if (!commentId.trim()) setCommentId("fb_comment_demo_1001");
    }
  };

  const confirmLive = () => {
    setMode("LIVE");
    setIsConfirmLiveModalOpen(false);
    if (isMockDemoString(senderId)) setSenderId("");
    if (isMockDemoString(postId)) setPostId("");
    if (isMockDemoString(commentId)) setCommentId("");
  };

  const liveValidationError = (() => {
    if (mode !== "LIVE") return null;
    if (!fbState?.capabilities?.liveFacebookEnabled) {
      return "ENABLE_LIVE_FACEBOOK is not 'true' on the server. Switch to MOCK mode or enable ENABLE_LIVE_FACEBOOK=true.";
    }
    if (!fbState?.connected || !fbState.activePage) {
      return "No connected Facebook Page found. Connect roadfacing.com first.";
    }
    if (fbState.activePage.healthStatus !== "HEALTHY") {
      return `Facebook Page ${fbState.activePage.pageName} status is ${fbState.activePage.healthStatus}. Verify & Refresh first.`;
    }
    if (eventKind === "PAGE_COMMENT_RECEIVED") {
      if (isMockDemoString(postId) || isMockDemoString(commentId)) {
        return "Enter genuine Facebook Post ID and Comment ID for LIVE comment dispatch.";
      }
    } else if (isMockDemoString(senderId)) {
      return "Enter a genuine Messenger user PSID for LIVE dispatch.";
    }
    return null;
  })();

  const executeTest = async () => {
    if (!selectedWorkflowId) {
      setError("Select or create a Facebook workflow first");
      return;
    }
    if (mode === "LIVE" && liveValidationError) {
      setError(liveValidationError);
      return;
    }

    setIsRunning(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch("/api/workflows/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId: selectedWorkflowId,
          platform: "FACEBOOK",
          mode,
          eventKind,
          pageId: pageId.trim(),
          senderId: senderId.trim(),
          senderName: senderName.trim(),
          text: messageText,
          postbackPayload: postbackPayload.trim(),
          isFirstMessage,
          messageCount: isFirstMessage ? 1 : 3,
          postId: postId.trim(),
          commentId: commentId.trim(),
          confirmedLive: mode === "LIVE",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Test failed");
      setResult(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setIsRunning(false);
    }
  };

  const loadFbPosts = async () => {
    setIsLoadingPosts(true);
    setError(null);
    try {
      const res = await fetch("/api/meta/facebook/media?limit=12");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load Page posts");
      setLoadedPosts(Array.isArray(data.posts) ? data.posts : []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setIsLoadingPosts(false);
    }
  };

  const loadPostComments = async (selectedPostId: string) => {
    setPostId(selectedPostId);
    setIsLoadingComments(true);
    try {
      const res = await fetch(
        `/api/meta/facebook/media?commentsFor=${encodeURIComponent(selectedPostId)}`
      );
      const data = await res.json();
      if (res.ok) {
        setLoadedComments(Array.isArray(data.comments) ? data.comments : []);
      }
    } catch {
      // silent
    } finally {
      setIsLoadingComments(false);
    }
  };

  return (
    <div className="space-y-8 max-w-7xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <FacebookIcon className="w-5 h-5 text-[#60A5FA]" />
            <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">
              Facebook Messenger &amp; Page Playground
            </h1>
            <Badge variant={mode === "LIVE" ? "live" : "mock"}>{mode} MODE</Badge>
          </div>
          <p className="text-sm text-[#A3A3A3] mt-1">
            Simulate Messenger messages, Get Started postbacks, Human Handover, and Page comments safely.
          </p>
        </div>

        <div className="flex items-center p-1 bg-[#141414] border border-[#222222] rounded-xl">
          <button
            type="button"
            onClick={() => handleModeChange("MOCK")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              mode === "MOCK" ? "bg-[#1E1B4B] text-[#A5B4FC]" : "text-[#737373]"
            }`}
          >
            Mock Mode
          </button>
          <button
            type="button"
            onClick={() => handleModeChange("LIVE")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              mode === "LIVE" ? "bg-[#064E3B] text-[#34D399]" : "text-[#737373]"
            }`}
          >
            Live Dispatch
          </button>
        </div>
      </div>

      {/* Connected Page Banner */}
      <div
        className={`p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
          fbState?.connected && fbState.activePage
            ? "bg-[#0F172A]/60 border-[#1E3A8A] text-[#BFDBFE]"
            : "bg-[#221A0E] border-[#423315] text-[#FDE68A]"
        }`}
      >
        <div className="flex items-center gap-2">
          {fbState?.connected && fbState.activePage ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-[#60A5FA] shrink-0" />
              <span>
                Connected Page: <strong>{fbState.activePage.pageName}</strong> (ID:{" "}
                <span className="font-mono">{fbState.activePage.pageId}</span>)
              </span>
            </>
          ) : (
            <>
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />
              <span>
                No Facebook Page connected yet. MOCK mode works immediately; connect roadfacing.com for LIVE tests.
              </span>
            </>
          )}
        </div>
        {fbState?.capabilities && (
          <span className="font-mono text-[11px] opacity-85">
            ENABLE_LIVE_FACEBOOK: {String(fbState.capabilities.liveFacebookEnabled)} • Graph{" "}
            {fbState.capabilities.apiVersion}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Controls */}
        <div className="lg:col-span-5">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#60A5FA]" />
                <span className="text-xs font-semibold uppercase tracking-wider font-mono text-[#F5F5F5]">
                  Facebook Event Payload
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                  Target Facebook Workflow
                </label>
                <select
                  value={selectedWorkflowId}
                  onChange={(e) => setSelectedWorkflowId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                >
                  {workflows.length === 0 ? (
                    <option value="">No Facebook workflows created yet</option>
                  ) : (
                    workflows.map((wf) => (
                      <option key={wf.id} value={wf.id}>
                        {wf.name} {!wf.isActive ? "(Paused)" : ""}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                  Facebook Event Type
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { key: "MESSAGE_RECEIVED" as const, label: "Messenger" },
                    { key: "POSTBACK_RECEIVED" as const, label: "Postback" },
                    { key: "PAGE_COMMENT_RECEIVED" as const, label: "Page Comment" },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setEventKind(opt.key)}
                      className={`py-2 px-2 rounded-lg border text-xs font-medium cursor-pointer ${
                        eventKind === opt.key
                          ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                          : "bg-[#111111] border-[#222222] text-[#A3A3A3]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#737373] mb-1.5">
                  Quick Presets
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(["PRICE", "BOOKING", "LOCATION", "HUMAN", "WELCOME"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => applyKeywordExample(k)}
                      className="px-2 py-1 rounded bg-[#141414] border border-[#262626] hover:border-[#404040] text-[11px] text-[#D4D4D4] cursor-pointer"
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Facebook Page ID
                  </label>
                  <input
                    type="text"
                    value={pageId}
                    onChange={(e) => setPageId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Sender Name
                  </label>
                  <input
                    type="text"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                  />
                </div>
              </div>

              {eventKind === "POSTBACK_RECEIVED" && (
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Postback Payload
                  </label>
                  <input
                    type="text"
                    value={postbackPayload}
                    onChange={(e) => setPostbackPayload(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                  />
                </div>
              )}

              {eventKind !== "PAGE_COMMENT_RECEIVED" && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                      Messenger Sender PSID {mode === "LIVE" ? "*" : ""}
                    </label>
                    <input
                      type="text"
                      value={senderId}
                      onChange={(e) => setSenderId(e.target.value)}
                      placeholder={mode === "LIVE" ? "Numeric PSID" : "psid_demo_1001"}
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#A3A3A3] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isFirstMessage}
                      onChange={(e) => setIsFirstMessage(e.target.checked)}
                    />
                    <span>Simulate First-Time User Message (triggers Welcome / First-Time rules)</span>
                  </label>
                </div>
              )}

              {eventKind === "PAGE_COMMENT_RECEIVED" && (
                <div className="space-y-3 pt-2 border-t border-[#1F1F1F]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#D4D4D4]">
                      Page Post / Reel &amp; Comment IDs
                    </span>
                    {fbState?.connected && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        isLoading={isLoadingPosts}
                        onClick={loadFbPosts}
                        leftIcon={<RefreshCw className="w-3 h-3" />}
                      >
                        Load FB Posts &amp; Reels
                      </Button>
                    )}
                  </div>

                  {loadedPosts.length > 0 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {loadedPosts.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => loadPostComments(p.id)}
                          className={`px-2 py-1 rounded border text-[10px] font-mono shrink-0 cursor-pointer ${
                            postId === p.id
                              ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                              : "bg-[#141414] border-[#262626] text-[#A3A3A3]"
                          }`}
                        >
                          [{p.mediaType || "POST"}]{" "}
                          {p.message ? p.message.slice(0, 20) : p.id.slice(-8)}
                        </button>
                      ))}
                    </div>
                  )}

                  {isLoadingComments ? (
                    <div className="text-[11px] text-[#737373]">Loading Page comments...</div>
                  ) : (
                    loadedComments.length > 0 && (
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {loadedComments.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setCommentId(c.id);
                              setMessageText(c.message);
                              setSenderName(c.fromName);
                            }}
                            className="w-full text-left p-2 rounded bg-[#141414] border border-[#222222] text-[11px] hover:border-[#3B82F6] cursor-pointer"
                          >
                            <strong>{c.fromName}:</strong> {c.message}
                          </button>
                        ))}
                      </div>
                    )
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={postId}
                      onChange={(e) => setPostId(e.target.value)}
                      placeholder="Facebook Post or Reel ID"
                      className="px-2.5 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                    />
                    <input
                      type="text"
                      value={commentId}
                      onChange={(e) => setCommentId(e.target.value)}
                      placeholder="Facebook Comment ID"
                      className="px-2.5 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                  {eventKind === "PAGE_COMMENT_RECEIVED" ? "Comment Text" : "Message Text"}
                </label>
                <textarea
                  rows={3}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                />
              </div>

              <Button
                type="button"
                variant={mode === "LIVE" ? "danger" : "primary"}
                className="w-full"
                isLoading={isRunning}
                onClick={executeTest}
                leftIcon={<Play className="w-4 h-4 fill-current" />}
              >
                {mode === "LIVE" ? "Dispatch Live Facebook Reply" : "Run Facebook Mock Test"}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Right Execution Inspector */}
        <div className="lg:col-span-7">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#A3A3A3]" />
                <span className="text-xs font-semibold uppercase tracking-wider font-mono text-[#F5F5F5]">
                  Facebook Execution Inspector
                </span>
              </div>
              {result && (
                <div className="flex items-center gap-2">
                  <Badge variant="mock">FACEBOOK</Badge>
                  <Badge
                    variant={
                      result.status === "SUCCESS"
                        ? "success"
                        : result.status === "SKIPPED"
                        ? "neutral"
                        : "danger"
                    }
                  >
                    {result.status}
                  </Badge>
                  <span className="text-xs font-mono text-[#737373]">{result.durationMs}ms</span>
                </div>
              )}
            </CardHeader>
            <CardContent>
              {error && (
                <div
                  role="alert"
                  className="mb-4 p-3 rounded-lg bg-[#7F1D1D]/30 border border-[#991B1B] text-xs text-[#FCA5A5]"
                >
                  {error}
                </div>
              )}

              {!result ? (
                <div className="p-12 text-center">
                  <FacebookIcon className="w-8 h-8 text-[#3B82F6]/40 mx-auto mb-2" />
                  <div className="text-xs text-[#A3A3A3]">Facebook Playground Ready</div>
                  <p className="text-[11px] text-[#737373] mt-1 max-w-sm mx-auto">
                    Test Messenger keyword replies, Welcome flows, Default fallback, Human Handover, or Page comments completely isolated from Instagram.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {result.errorMessage && (
                    <div className="p-3.5 rounded-lg bg-[#7F1D1D]/30 border border-[#991B1B] text-xs text-[#FCA5A5]">
                      {result.errorMessage}
                    </div>
                  )}

                  <div className="space-y-2 border-l border-[#222222] pl-4 ml-2">
                    {result.timeline.map((step, idx) => {
                      const expanded = Boolean(expandedSteps[idx]);
                      return (
                        <div key={idx} className="p-3 rounded-lg bg-[#141414] border border-[#222222]">
                          <div
                            onClick={() =>
                              setExpandedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                            className="flex items-center justify-between cursor-pointer"
                          >
                            <div className="text-xs">
                              <span className="font-mono font-medium text-[#F5F5F5]">
                                {step.step}
                              </span>{" "}
                              <span className="text-[#A3A3A3]">— {step.description}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-mono text-[#737373]">
                                {step.durationMs}ms
                              </span>
                              {step.details &&
                                (expanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-[#737373]" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-[#737373]" />
                                ))}
                            </div>
                          </div>
                          {expanded && step.details && (
                            <div className="mt-2 pt-2 border-t border-[#1F1F1F]">
                              <JsonViewer data={step.details} maxHeight="140px" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {(result.generatedMessage || result.generatedPublicReply || result.handoverTriggered) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {result.generatedMessage && (
                        <div className="p-4 rounded-lg bg-[#141414] border border-[#222222] space-y-1">
                          <span className="text-[11px] uppercase tracking-wider text-[#60A5FA] font-mono block">
                            Prepared Messenger Reply
                          </span>
                          <p className="text-xs text-[#F5F5F5] italic">&quot;{result.generatedMessage}&quot;</p>
                        </div>
                      )}
                      {result.generatedPublicReply && (
                        <div className="p-4 rounded-lg bg-[#141414] border border-[#222222] space-y-1">
                          <span className="text-[11px] uppercase tracking-wider text-[#34D399] font-mono block">
                            Prepared FB Public Comment Reply
                          </span>
                          <p className="text-xs text-[#F5F5F5] italic">
                            &quot;{result.generatedPublicReply}&quot;
                          </p>
                        </div>
                      )}
                      {result.handoverTriggered && (
                        <div className="p-4 rounded-lg bg-[#45310A]/30 border border-[#78350F] space-y-1">
                          <span className="text-[11px] uppercase tracking-wider text-[#FBBF24] font-mono block">
                            Human Handover Activated
                          </span>
                          <p className="text-xs text-[#FDE68A]">
                            Thread control passed to human Page Inbox receiver.
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  <JsonViewer
                    data={result.responsePayload}
                    title="Sanitized Facebook Execution Payload"
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Live Mode Confirmation Modal */}
      <Modal
        isOpen={isConfirmLiveModalOpen}
        onClose={() => setIsConfirmLiveModalOpen(false)}
        title="Enable Live Facebook Dispatch"
        description="Warning: Live mode sends actual Messenger replies or Facebook Page comment replies via Facebook Graph API."
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-lg bg-[#2D1414] border border-[#4B1E1E] text-xs text-[#F87171] space-y-1.5">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Real Facebook Graph API Calls Enabled</span>
            </div>
            <p>Demo IDs are blocked in LIVE mode. Only genuine numeric PSIDs, Page IDs, and Comment IDs are permitted.</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setIsConfirmLiveModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={confirmLive}>
              Enable Live Mode
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
