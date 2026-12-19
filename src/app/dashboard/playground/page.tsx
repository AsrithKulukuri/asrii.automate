"use client";

import React, { useState, useEffect, Suspense } from "react";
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
  Film,
  RefreshCw,
} from "lucide-react";
import type { InstagramCommentItem, InstagramMediaItem } from "@/lib/meta/types";
import { usePlatform } from "@/components/providers/PlatformProvider";
import { FacebookPlaygroundPanel } from "@/components/playground/FacebookPlaygroundPanel";

interface WorkflowOption {
  id: string;
  name: string;
  isActive: boolean;
}

interface StepLog {
  step: string;
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "WARNING" | "INFO";
  durationMs: number;
  description: string;
  details?: Record<string, unknown>;
}

interface TestResult {
  executionId: string;
  status: "SUCCESS" | "FAILED" | "SKIPPED" | "UNSUPPORTED";
  mode: "MOCK" | "LIVE";
  workflowName: string;
  durationMs: number;
  timeline: StepLog[];
  generatedMessage?: string;
  generatedPublicReply?: string;
  responsePayload: Record<string, unknown>;
  errorMessage?: string;
}

interface ConnectedMetaState {
  connected: boolean;
  account: {
    igUserId: string;
    igUsername: string;
    healthStatus: string;
    missingPermissions?: string[];
    tokenStatus?: string;
  } | null;
  capabilities?: {
    liveMetaEnabled: boolean;
    loginProvider: string;
    apiVersion: string;
  };
}

function isMockDemoString(value: string): boolean {
  const trimmed = value.trim();
  return (
    !trimmed ||
    /^(post|comment)_(demo|sample|mock|test)/i.test(trimmed) ||
    /(^|_)(demo|mock|sample|placeholder)(_|$)/i.test(trimmed)
  );
}

function PlaygroundContent() {
  const searchParams = useSearchParams();
  const initialWorkflowId = searchParams.get("workflowId");

  const [workflows, setWorkflows] = useState<WorkflowOption[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(initialWorkflowId || "");
  const [mode, setMode] = useState<"MOCK" | "LIVE">("MOCK");
  const [isConfirmLiveModalOpen, setIsConfirmLiveModalOpen] = useState(false);
  const [metaState, setMetaState] = useState<ConnectedMetaState | null>(null);

  // Form State
  const [postId, setPostId] = useState("post_demo_001");
  const [commentId, setCommentId] = useState("comment_demo_1001");
  const [username, setUsername] = useState("test_customer");
  const [commentText, setCommentText] = useState("Can you send me the price?");

  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({});

  // Real Post & Comment Quick-Loader
  const [loadedMedia, setLoadedMedia] = useState<InstagramMediaItem[]>([]);
  const [loadedComments, setLoadedComments] = useState<InstagramCommentItem[]>([]);
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [isLoadingComments, setIsLoadingComments] = useState(false);

  useEffect(() => {
    async function loadData() {
      try {
        const [wfRes, accRes] = await Promise.all([
          fetch("/api/workflows?platform=INSTAGRAM"),
          fetch("/api/meta/account"),
        ]);
        const wfData = await wfRes.json();
        if (wfData.workflows && wfData.workflows.length > 0) {
          setWorkflows(wfData.workflows);
          if (!selectedWorkflowId) {
            setSelectedWorkflowId(wfData.workflows[0].id);
          }
        }
        const accData = await accRes.json();
        setMetaState(accData);
      } catch (e) {
        console.error(e);
      }
    }
    loadData();
  }, [selectedWorkflowId]);

  const loadExample = (type: "PRICE" | "VIP" | "UNMATCHED" | "SPAM") => {
    // Never overwrite real Meta IDs with mock IDs when in LIVE mode
    if (mode === "MOCK") {
      setPostId("post_demo_001");
      setCommentId(`comment_demo_${Date.now().toString().slice(-4)}`);
    }

    switch (type) {
      case "PRICE":
        if (mode === "MOCK") setUsername("alex_tech");
        setCommentText("What is the price of this SaaS?");
        break;
      case "VIP":
        if (mode === "MOCK") setUsername("elena_growth");
        setCommentText("Can you share the VIP early access invite?");
        break;
      case "UNMATCHED":
        if (mode === "MOCK") setUsername("john_traveler");
        setCommentText("Awesome background and visuals! Keep it up.");
        break;
      case "SPAM":
        if (mode === "MOCK") setUsername("bot_promo_99");
        setCommentText("Check your price, this is a spam promo.");
        break;
    }
  };

  const handleModeChange = (newMode: "MOCK" | "LIVE") => {
    setError(null);
    setResult(null);
    if (newMode === "LIVE") {
      setIsConfirmLiveModalOpen(true);
    } else {
      setMode("MOCK");
      if (!postId.trim()) setPostId("post_demo_001");
      if (!commentId.trim()) setCommentId("comment_demo_1001");
      if (!username.trim()) setUsername("test_customer");
    }
  };

  const confirmEnableLiveMode = () => {
    setMode("LIVE");
    setIsConfirmLiveModalOpen(false);
    // Strip demonstration values so mock IDs cannot accidentally be sent to Meta
    if (isMockDemoString(postId)) setPostId("");
    if (isMockDemoString(commentId)) setCommentId("");
    if (username === "test_customer") setUsername("");
  };

  const liveValidationError = (() => {
    if (mode !== "LIVE") return null;
    if (!metaState?.capabilities?.liveMetaEnabled) {
      return "Server ENABLE_LIVE_META is not enabled. Set ENABLE_LIVE_META=true in environment variables to run LIVE dispatch.";
    }
    if (!metaState?.connected || !metaState.account) {
      return "No real Instagram Professional account is connected. Connect an account first.";
    }
    if (metaState.account.healthStatus !== "HEALTHY") {
      return `Connected account @${metaState.account.igUsername} status is ${metaState.account.healthStatus}. Verify & refresh in Connect Meta.`;
    }
    if (isMockDemoString(commentId) || !/^\d{5,30}$/.test(commentId.trim())) {
      return "Enter a genuine numeric Meta Comment ID (e.g. from an Instagram webhook event). Mock/demo IDs are blocked in LIVE mode.";
    }
    if (isMockDemoString(postId) || !/^\d{5,30}$/.test(postId.trim())) {
      return "Enter a genuine numeric Meta Post/Media ID. Mock/demo IDs are blocked in LIVE mode.";
    }
    return null;
  })();

  const executeTest = async (confirmedLive = false) => {
    if (!selectedWorkflowId) {
      setError("Please select a workflow to test");
      return;
    }
    if (!commentText.trim()) {
      setError("Please enter comment text");
      return;
    }
    if (mode === "LIVE" && liveValidationError) {
      setError(liveValidationError);
      return;
    }

    setIsRunning(true);
    setResult(null);
    setError(null);

    try {
      const res = await fetch("/api/workflows/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId: selectedWorkflowId,
          mode,
          postId: postId.trim(),
          commentId: commentId.trim(),
          username: username.trim(),
          text: commentText,
          confirmedLive: mode === "LIVE" ? confirmedLive : false,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Test failed");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test failed");
    } finally {
      setIsRunning(false);
    }
  };

  const toggleStepExpand = (index: number) => {
    setExpandedSteps((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const loadAccountMediaForTesting = async () => {
    setIsLoadingMedia(true);
    setError(null);
    try {
      const res = await fetch("/api/meta/media?limit=15");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load Posts & Reels");
      setLoadedMedia(Array.isArray(data.media) ? data.media : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load media");
    } finally {
      setIsLoadingMedia(false);
    }
  };

  const selectRealMediaForTest = async (mediaId: string) => {
    if (!mediaId) return;
    setPostId(mediaId);
    setLoadedComments([]);
    setIsLoadingComments(true);
    try {
      const res = await fetch(`/api/meta/media?commentsFor=${encodeURIComponent(mediaId)}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.comments)) {
        setLoadedComments(data.comments);
      }
    } catch {
      // ignore optional comment preview error
    } finally {
      setIsLoadingComments(false);
    }
  };

  const applyRealCommentForTest = (c: InstagramCommentItem) => {
    setCommentId(c.id);
    setUsername(c.username);
    setCommentText(c.text);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">
            Testing Playground
          </h1>
          <p className="text-sm text-[#A3A3A3] mt-1">
            Test workflows safely in Mock Mode with demo IDs, or dispatch real Meta API replies in Live Mode with genuine Instagram resource IDs.
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-2 p-1 rounded-xl bg-[#141414] border border-[#262626] self-start">
          <button
            type="button"
            onClick={() => handleModeChange("MOCK")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-medium transition-all ${
              mode === "MOCK"
                ? "bg-[#252525] text-[#F5F5F5] shadow-xs"
                : "text-[#737373] hover:text-[#A3A3A3]"
            }`}
          >
            MOCK MODE
          </button>
          <button
            type="button"
            onClick={() => handleModeChange("LIVE")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-medium transition-all ${
              mode === "LIVE"
                ? "bg-[#065F46] text-[#6EE7B7] shadow-xs"
                : "text-[#737373] hover:text-[#A3A3A3]"
            }`}
          >
            LIVE MODE
          </button>
        </div>
      </div>

      {/* Live Mode Status Banner */}
      {mode === "LIVE" && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-start gap-2.5 ${
            metaState?.connected && metaState?.capabilities?.liveMetaEnabled && metaState.account?.healthStatus === "HEALTHY"
              ? "bg-[#064E3B]/25 border-[#065F46] text-[#6EE7B7]"
              : "bg-[#7F1D1D]/25 border-[#991B1B] text-[#FCA5A5]"
          }`}
        >
          {metaState?.connected && metaState?.capabilities?.liveMetaEnabled && metaState.account?.healthStatus === "HEALTHY" ? (
            <>
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  Live Dispatch Armed: @{metaState.account.igUsername} (ID: {metaState.account.igUserId})
                </span>
                <p className="text-[11px] opacity-90 mt-0.5">
                  Requires genuine numeric Meta Post ID &amp; Comment ID from a real Instagram comment/webhook. Demo IDs are strictly rejected.
                </p>
              </div>
            </>
          ) : (
            <>
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#EF4444]" />
              <div>
                <span className="font-semibold">Live Dispatch Prerequisites Not Met</span>
                <p className="text-[11px] mt-0.5">
                  {!metaState?.capabilities?.liveMetaEnabled
                    ? "ENABLE_LIVE_META is not enabled on the server."
                    : !metaState?.connected
                    ? "No real Instagram account connected."
                    : `Connected account health is ${metaState.account?.healthStatus}.`}
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* Two-Column Testing Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Event Generator */}
        <div className="lg:col-span-5 space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#A3A3A3]" />
                <span className="text-xs font-semibold text-[#F5F5F5] uppercase tracking-wider font-mono">
                  {mode === "LIVE" ? "Live Meta Comment Event" : "Simulate an Instagram Event"}
                </span>
              </div>
              <Badge variant={mode === "LIVE" ? "live" : "mock"}>
                {mode === "LIVE" ? "CALLS META API" : "SAFE SANDBOX"}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Preset Examples */}
              <div>
                <label className="block text-[11px] font-mono text-[#737373] uppercase tracking-wider mb-1.5">
                  {mode === "LIVE" ? "Sample Comment Text Only" : "Load Example Payload"}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => loadExample("PRICE")}
                    className="px-2 py-1 rounded bg-[#1A1A1A] border border-[#2B2B2B] hover:text-[#F5F5F5] text-xs font-mono transition-colors"
                  >
                    Price Inquiry
                  </button>
                  <button
                    type="button"
                    onClick={() => loadExample("VIP")}
                    className="px-2 py-1 rounded bg-[#1A1A1A] border border-[#2B2B2B] hover:text-[#F5F5F5] text-xs font-mono transition-colors"
                  >
                    VIP Access
                  </button>
                  <button
                    type="button"
                    onClick={() => loadExample("UNMATCHED")}
                    className="px-2 py-1 rounded bg-[#1A1A1A] border border-[#2B2B2B] hover:text-[#F5F5F5] text-xs font-mono transition-colors"
                  >
                    Unmatched
                  </button>
                  <button
                    type="button"
                    onClick={() => loadExample("SPAM")}
                    className="px-2 py-1 rounded bg-[#1A1A1A] border border-[#2B2B2B] hover:text-[#F5F5F5] text-xs font-mono transition-colors"
                  >
                    Excluded Spam
                  </button>
                </div>
              </div>

              {/* Workflow Selector */}
              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                  Target Workflow
                </label>
                <select
                  value={selectedWorkflowId}
                  onChange={(e) => setSelectedWorkflowId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                >
                  {workflows.map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.name} {!wf.isActive ? "(Paused)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              {/* Real Post/Reel & Comment Quick Loader */}
              {metaState?.connected && (
                <div className="p-3 rounded-lg bg-[#0E0E0E] border border-[#222222] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-[#A3A3A3] flex items-center gap-1.5">
                      <Film className="w-3.5 h-3.5 text-[#34D399]" />
                      Load Real Post / Reel from @{metaState.account?.igUsername}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      isLoading={isLoadingMedia}
                      onClick={loadAccountMediaForTesting}
                      leftIcon={<RefreshCw className="w-3 h-3" />}
                    >
                      {loadedMedia.length > 0 ? "Reload" : "Load Media"}
                    </Button>
                  </div>

                  {loadedMedia.length > 0 && (
                    <select
                      value={loadedMedia.some((m) => m.id === postId) ? postId : ""}
                      onChange={(e) => selectRealMediaForTest(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#34D399]"
                    >
                      <option value="">Select a Post or Reel to fill Post ID...</option>
                      {loadedMedia.map((m) => (
                        <option key={m.id} value={m.id}>
                          [{m.media_product_type === "REELS" ? "REEL" : "POST"}]{" "}
                          {m.caption ? m.caption.replace(/\s+/g, " ").slice(0, 42) : m.id} (💬 {m.comments_count ?? 0})
                        </option>
                      ))}
                    </select>
                  )}

                  {isLoadingComments && (
                    <div className="text-[11px] font-mono text-[#737373]">Loading recent comments...</div>
                  )}

                  {loadedComments.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-mono uppercase text-[#737373]">
                        Click a real comment to auto-fill Comment ID &amp; Text:
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        {loadedComments.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => applyRealCommentForTest(c)}
                            className="px-2 py-1 rounded bg-[#161616] border border-[#2B2B2B] hover:border-[#34D399] text-[11px] text-[#E5E5E5] text-left truncate max-w-full"
                          >
                            <span className="font-mono text-[#34D399]">@{c.username}</span>: &quot;{c.text.slice(0, 32)}&quot;
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Comment Text */}
              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                  Comment Text
                </label>
                <textarea
                  rows={3}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="e.g. Can you send me the price?"
                  className="w-full p-3 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                />
              </div>

              {/* Event Metadata */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={mode === "LIVE" ? "real_commenter_handle" : "test_customer"}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    {mode === "LIVE" ? "Real Meta Post ID *" : "Post ID"}
                  </label>
                  <input
                    type="text"
                    value={postId}
                    onChange={(e) => setPostId(e.target.value)}
                    placeholder={mode === "LIVE" ? "e.g. 17912345678901234" : "post_demo_001"}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                  {mode === "LIVE" ? "Real Meta Comment ID *" : "Comment ID"}
                </label>
                <input
                  type="text"
                  value={commentId}
                  onChange={(e) => setCommentId(e.target.value)}
                  placeholder={mode === "LIVE" ? "e.g. 17987654321098765" : "comment_demo_1001"}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                />
              </div>

              {/* Action Button */}
              <div className="pt-2">
                <Button
                  type="button"
                  variant={mode === "LIVE" ? "danger" : "primary"}
                  className="w-full"
                  isLoading={isRunning}
                  onClick={() => executeTest(mode === "LIVE")}
                  leftIcon={<Play className="w-4 h-4 fill-current" />}
                >
                  {mode === "LIVE" ? "Dispatch Live Test via Meta" : "Run Mock Test"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Execution Timeline & Inspector */}
        <div className="lg:col-span-7 space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#A3A3A3]" />
                <span className="text-xs font-semibold text-[#F5F5F5] uppercase tracking-wider font-mono">
                  Execution Inspector
                </span>
              </div>
              {result && (
                <div className="flex items-center gap-2">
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
                  <span className="text-xs text-[#737373] font-mono">
                    {result.durationMs}ms
                  </span>
                </div>
              )}
            </CardHeader>
            <CardContent>
              {error && (
                <div role="alert" className="mb-4 p-3 rounded-lg bg-[#7F1D1D]/30 border border-[#991B1B] text-xs text-[#FCA5A5]">
                  {error}
                </div>
              )}
              {!result ? (
                <div className="p-12 text-center">
                  <Play className="w-8 h-8 text-[#404040] mx-auto mb-2" />
                  <div className="text-xs text-[#A3A3A3]">Playground Ready</div>
                  <p className="text-[11px] text-[#737373] mt-1 max-w-sm mx-auto">
                    {mode === "LIVE"
                      ? "Enter genuine Meta Post and Comment IDs to test live Graph API dispatch."
                      : 'Click "Run Mock Test" to simulate webhook ingestion, condition matching, and private reply generation.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {result.errorMessage && (
                    <div className="p-3.5 rounded-lg bg-[#7F1D1D]/30 border border-[#991B1B] text-xs text-[#FCA5A5] space-y-1">
                      <div className="font-semibold text-[#F87171]">
                        {result.errorMessage}
                      </div>
                      {typeof result.responsePayload?.troubleshooting === "string" && (
                        <p className="text-[11px] text-[#FECACA]">
                          {result.responsePayload.troubleshooting}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Step-by-Step Timeline */}
                  <div>
                    <h3 className="text-xs font-semibold text-[#A3A3A3] uppercase tracking-wider font-mono mb-3">
                      Execution Timeline
                    </h3>
                    <div className="space-y-2 border-l border-[#222222] pl-4 ml-2">
                      {result.timeline.map((step, idx) => {
                        const isExpanded = Boolean(expandedSteps[idx]);
                        return (
                          <div key={idx} className="relative group">
                            <div className="absolute -left-[23px] top-1 w-3.5 h-3.5 rounded-full bg-[#111111] border border-[#333333] flex items-center justify-center">
                              {step.status === "SUCCESS" ? (
                                <div className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
                              ) : step.status === "SKIPPED" ? (
                                <div className="w-1.5 h-1.5 rounded-full bg-[#A3A3A3]" />
                              ) : step.status === "WARNING" ? (
                                <div className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                              ) : (
                                <div className="w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
                              )}
                            </div>

                            <div className="p-3 rounded-lg bg-[#141414] border border-[#222222] hover:border-[#2A2A2A] transition-colors">
                              <div
                                className="flex items-center justify-between cursor-pointer select-none"
                                onClick={() => toggleStepExpand(idx)}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono font-medium text-[#F5F5F5]">
                                    {step.step}
                                  </span>
                                  <span className="text-xs text-[#A3A3A3]">
                                    — {step.description}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] text-[#737373] font-mono">
                                    {step.durationMs}ms
                                  </span>
                                  {step.details && (
                                    isExpanded ? (
                                      <ChevronUp className="w-3.5 h-3.5 text-[#737373]" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5 text-[#737373]" />
                                    )
                                  )}
                                </div>
                              </div>

                              {isExpanded && step.details && (
                                <div className="mt-2.5 pt-2.5 border-t border-[#1F1F1F]">
                                  <JsonViewer data={step.details} maxHeight="160px" />
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Generated Message Previews (DM + Public Comment) */}
                  {(result.generatedMessage || result.generatedPublicReply) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {result.generatedMessage && (
                        <div className="p-4 rounded-lg bg-[#141414] border border-[#222222] space-y-1.5">
                          <span className="text-[11px] uppercase tracking-wider text-[#34D399] font-mono block">
                            Prepared Private DM Reply
                          </span>
                          <p className="text-xs text-[#F5F5F5] italic leading-relaxed">
                            &quot;{result.generatedMessage}&quot;
                          </p>
                        </div>
                      )}
                      {result.generatedPublicReply && (
                        <div className="p-4 rounded-lg bg-[#141414] border border-[#222222] space-y-1.5">
                          <span className="text-[11px] uppercase tracking-wider text-[#60A5FA] font-mono block">
                            Prepared Public Comment Reply
                          </span>
                          <p className="text-xs text-[#F5F5F5] italic leading-relaxed">
                            &quot;{result.generatedPublicReply}&quot;
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Structured Response Payload (Sanitized) */}
                  <div>
                    <h3 className="text-xs font-semibold text-[#A3A3A3] uppercase tracking-wider font-mono mb-2">
                      Sanitized Output Payload
                    </h3>
                    <JsonViewer
                      data={result.responsePayload}
                      title="API Response Payload (Zero Tokens Leaked)"
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Live Mode Explicit Confirmation Modal */}
      <Modal
        isOpen={isConfirmLiveModalOpen}
        onClose={() => setIsConfirmLiveModalOpen(false)}
        title="Enable Live Mode Dispatch"
        description="Warning: Live mode calls the real Meta Graph API and sends actual private replies to live Instagram users."
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-lg bg-[#2D1414] border border-[#4B1E1E] text-xs text-[#F87171] space-y-2">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Real Messages Will Be Sent</span>
            </div>
            <p>
              When Live Mode is enabled, the backend will decrypt your stored token and call Meta&apos;s <code>/{`{ig-user-id}`}/messages</code> endpoint.
            </p>
            <p>
              Demo IDs (<code>post_demo_001</code>, <code>comment_demo_1001</code>) will be cleared and strictly blocked in Live Mode. Only genuine Meta numeric resource IDs are accepted.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsConfirmLiveModalOpen(false)}
            >
              Cancel (Stay in Mock Mode)
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={confirmEnableLiveMode}
            >
              I Understand, Enable Live Mode
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function PlaygroundPage() {
  const { platform } = usePlatform();

  return (
    <Suspense fallback={<div className="p-8 text-xs text-[#737373]">Loading playground...</div>}>
      {platform === "FACEBOOK" ? <FacebookPlaygroundPanel /> : <PlaygroundContent />}
    </Suspense>
  );
}
