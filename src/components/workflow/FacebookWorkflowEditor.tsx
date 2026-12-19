"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardHeader, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Save,
  Zap,
  Plus,
  X,
  CheckCircle2,
  AlertCircle,
  MessagesSquare,
  MessageSquare,
  UserCheck,
  Sparkles,
  RefreshCw,
  Check,
} from "lucide-react";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import type { MatchType } from "@/lib/engine/matcher";
import type { FacebookPostItem } from "@/lib/meta/facebook/types";

export interface FacebookWorkflowInitialData {
  id?: string;
  facebookPageId?: string | null;
  name: string;
  description?: string;
  isActive: boolean;
  triggerConfig: {
    type?: string;
    pageId?: string | null;
    postId?: string | null;
    postIds?: string[];
    postbackPayload?: string;
  };
  conditionConfig: {
    matchType?: MatchType;
    keywords?: string[];
    excludedKeywords?: string[];
    caseSensitive?: boolean;
    postId?: string | null;
    postIds?: string[];
    conversationFilter?: "ANY" | "FIRST_MESSAGE" | "RETURNING_USER";
  };
  actionConfig: {
    type?: string;
    dmEnabled?: boolean;
    template?: string;
    publicReplyEnabled?: boolean;
    publicReplyTemplate?: string;
    publicReplyTemplates?: string[];
    handoverTargetAppId?: string;
    handoverNote?: string;
  };
}

type FbAutomationPresetKey =
  | "MESSENGER_MESSAGE"
  | "MESSENGER_WELCOME"
  | "MESSENGER_DEFAULT"
  | "MESSENGER_POSTBACK"
  | "HUMAN_HANDOVER"
  | "FACEBOOK_COMMENT";

const FACEBOOK_KEYWORD_PRESETS: Array<{ label: string; keywords: string[] }> = [
  { label: "+ Price / Offers", keywords: ["price", "cost", "pricing", "offers", "discount"] },
  { label: "+ Booking / Timing", keywords: ["booking", "book", "timing", "hours", "appointment"] },
  { label: "+ Location / Contact", keywords: ["location", "address", "contact", "phone", "map"] },
  { label: "+ Agent / Support", keywords: ["human", "agent", "support", "help", "talk"] },
];

const MESSENGER_TEMPLATE_PRESETS: Array<{ label: string; template: string }> = [
  {
    label: "Pricing & Offers",
    template:
      "Hi {{name}}! Thanks for reaching out. Our packages start at $49/mo with current seasonal offers available. Reply BOOKING to reserve or CONTACT for our team!",
  },
  {
    label: "Location & Timing",
    template:
      "Hi {{name}}! We are open Mon-Sat from 9:00 AM to 7:00 PM. Visit us or share your city and we will send exact directions right away.",
  },
  {
    label: "Welcome Greeting",
    template:
      "Welcome to our Page, {{name}}! Reply with PRICE, LOCATION, BOOKING, or CONTACT anytime and we will respond right here in Messenger.",
  },
  {
    label: "Default Fallback",
    template:
      "Thanks for messaging us, {{name}}! Our automated assistant did not catch a keyword, or reply HUMAN anytime to speak directly with a team member.",
  },
];

export function FacebookWorkflowEditor({
  initialData,
}: {
  initialData?: FacebookWorkflowInitialData;
}) {
  const router = useRouter();

  const deriveInitialPreset = (): FbAutomationPresetKey => {
    if (initialData?.actionConfig?.type === "HUMAN_HANDOVER") return "HUMAN_HANDOVER";
    const t = initialData?.triggerConfig?.type;
    if (t === "MESSENGER_WELCOME") return "MESSENGER_WELCOME";
    if (t === "MESSENGER_DEFAULT") return "MESSENGER_DEFAULT";
    if (t === "MESSENGER_POSTBACK") return "MESSENGER_POSTBACK";
    if (t === "FACEBOOK_COMMENT") return "FACEBOOK_COMMENT";
    return "MESSENGER_MESSAGE";
  };

  const [presetKey, setPresetKey] = useState<FbAutomationPresetKey>(deriveInitialPreset);
  const [name, setName] = useState(initialData?.name || "Messenger Keyword Auto-Reply");
  const [description, setDescription] = useState(
    initialData?.description || "Responds to incoming Facebook Messenger messages matching keywords"
  );
  const [isActive, setIsActive] = useState(initialData?.isActive ?? true);

  // Connected Facebook Pages selector
  const [connectedPages, setConnectedPages] = useState<
    Array<{ id: string; pageId: string; pageName: string; isDefault: boolean }>
  >([]);
  const [selectedPageRecordId, setSelectedPageRecordId] = useState<string>(
    initialData?.facebookPageId || ""
  );

  // Trigger / Postback / Comments Scope
  const [postbackPayload, setPostbackPayload] = useState(
    initialData?.triggerConfig?.postbackPayload || "GET_STARTED"
  );
  const [fbPostsScope, setFbPostsScope] = useState<"ALL" | "SPECIFIC">(
    (initialData?.triggerConfig?.postIds?.length || 0) > 0 || initialData?.triggerConfig?.postId
      ? "SPECIFIC"
      : "ALL"
  );
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>(() => {
    const set = new Set<string>();
    for (const id of initialData?.triggerConfig?.postIds || []) if (id) set.add(id);
    if (initialData?.triggerConfig?.postId) set.add(initialData.triggerConfig.postId);
    return Array.from(set);
  });
  const [loadedFbPosts, setLoadedFbPosts] = useState<FacebookPostItem[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [manualPostId, setManualPostId] = useState("");

  // Condition config
  const [matchType, setMatchType] = useState<MatchType>(
    initialData?.conditionConfig?.matchType || "CONTAINS_ANY"
  );
  const [keywords, setKeywords] = useState<string[]>(
    initialData?.conditionConfig?.keywords || ["price", "location", "booking", "timing", "contact", "offers"]
  );
  const [excludedKeywords, setExcludedKeywords] = useState<string[]>(
    initialData?.conditionConfig?.excludedKeywords || ["spam"]
  );
  const [caseSensitive, setCaseSensitive] = useState(
    initialData?.conditionConfig?.caseSensitive ?? false
  );
  const [conversationFilter, setConversationFilter] = useState<"ANY" | "FIRST_MESSAGE" | "RETURNING_USER">(
    initialData?.conditionConfig?.conversationFilter || "ANY"
  );

  const [kwInput, setKwInput] = useState("");
  const [excInput, setExcInput] = useState("");

  // Action config
  const [template, setTemplate] = useState(
    initialData?.actionConfig?.template ||
      "Hi {{name}}! Thanks for messaging us. Pricing starts at $49/mo and bookings are open daily. Reply CONTACT if you want us to call you!"
  );
  const [fbCommentPrivateEnabled, setFbCommentPrivateEnabled] = useState(
    initialData?.actionConfig?.dmEnabled !== false
  );
  const [fbCommentPublicEnabled, setFbCommentPublicEnabled] = useState(
    initialData?.actionConfig?.publicReplyEnabled ?? true
  );
  const [fbPublicReplies, setFbPublicReplies] = useState<string[]>(() => {
    const arr = initialData?.actionConfig?.publicReplyTemplates;
    if (Array.isArray(arr) && arr.length > 0) return arr;
    if (initialData?.actionConfig?.publicReplyTemplate?.trim()) {
      return [initialData.actionConfig.publicReplyTemplate.trim()];
    }
    return ["Thanks for commenting! Sent details via Messenger 📩"];
  });
  const [pubReplyInput, setPubReplyInput] = useState("");
  const [handoverTargetAppId, setHandoverTargetAppId] = useState(
    initialData?.actionConfig?.handoverTargetAppId || "263902037430900"
  );
  const [handoverNote, setHandoverNote] = useState(
    initialData?.actionConfig?.handoverNote || "Transferred to human support via workflow"
  );

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    async function loadPages() {
      try {
        const res = await fetch("/api/meta/facebook/pages");
        if (res.ok) {
          const data = await res.json();
          if (!ignore && Array.isArray(data.pages)) {
            setConnectedPages(data.pages);
          }
        }
      } catch {
        // ignore
      }
    }
    loadPages();
    return () => {
      ignore = true;
    };
  }, []);

  const handleLoadFbPosts = async () => {
    setPostsLoading(true);
    setPostsError(null);
    try {
      const qs = selectedPageRecordId
        ? `?facebookPageId=${encodeURIComponent(selectedPageRecordId)}`
        : "";
      const res = await fetch(`/api/meta/facebook/media${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load Page posts");
      if (!data.connected) {
        setPostsError("Connect a Facebook Page first to browse its Page posts.");
        return;
      }
      setLoadedFbPosts(Array.isArray(data.posts) ? data.posts : []);
    } catch (err) {
      setPostsError((err as Error).message);
    } finally {
      setPostsLoading(false);
    }
  };

  const applyPreset = (key: FbAutomationPresetKey) => {
    setPresetKey(key);
    setErrorMessage(null);
    if (!initialData?.id) {
      switch (key) {
        case "MESSENGER_WELCOME":
          setName("Messenger Welcome Greeting");
          setDescription("Sends an initial greeting on first message or Get Started postback");
          setMatchType("ANY_COMMENT");
          setKeywords([]);
          setTemplate(MESSENGER_TEMPLATE_PRESETS[2].template);
          break;
        case "MESSENGER_DEFAULT":
          setName("Messenger Default Fallback Reply");
          setDescription("Fallback Messenger reply triggered only when no keyword workflow matches");
          setMatchType("ANY_COMMENT");
          setKeywords([]);
          setTemplate(MESSENGER_TEMPLATE_PRESETS[3].template);
          break;
        case "MESSENGER_POSTBACK":
          setName("Messenger Button / Postback Flow");
          setDescription("Responds when user taps persistent menu or button postback payload");
          setMatchType("ANY_COMMENT");
          setKeywords([]);
          break;
        case "HUMAN_HANDOVER":
          setName("Human Agent Support Handover");
          setDescription("Transfers Messenger conversation thread control to Meta Page Inbox");
          setMatchType("CONTAINS_ANY");
          setKeywords(["human", "agent", "support", "manager"]);
          setTemplate("Got it {{name}} — transferring your chat to a live team member right now!");
          break;
        case "FACEBOOK_COMMENT":
          setName("Facebook Page Comment Auto-Reply");
          setDescription("Replies publicly on Page post comments and/or privately via Messenger");
          setMatchType("CONTAINS_ANY");
          setKeywords(["price", "details", "link"]);
          setTemplate("Hi {{name}}! Here are the details you asked about in your comment.");
          break;
        case "MESSENGER_MESSAGE":
        default:
          setName("Messenger Keyword Auto-Reply");
          setDescription("Responds automatically to Messenger messages matching keywords");
          setMatchType("CONTAINS_ANY");
          setKeywords(["price", "location", "booking", "timing", "contact", "offers"]);
          setTemplate(MESSENGER_TEMPLATE_PRESETS[0].template);
          break;
      }
    }
  };

  const addKeywords = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      setKeywords(Array.from(new Set([...keywords, ...parts])));
    }
    setKwInput("");
  };

  const addExcluded = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      setExcludedKeywords(Array.from(new Set([...excludedKeywords, ...parts])));
    }
    setExcInput("");
  };

  const togglePostSelection = (id: string) => {
    setSelectedPostIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    if (!name.trim()) {
      setErrorMessage("Workflow name is required");
      return;
    }

    const triggerType =
      presetKey === "HUMAN_HANDOVER" ? "MESSENGER_MESSAGE" : presetKey;
    const actionType =
      presetKey === "HUMAN_HANDOVER"
        ? "HUMAN_HANDOVER"
        : presetKey === "FACEBOOK_COMMENT"
        ? "FACEBOOK_COMMENT_REPLY"
        : "MESSENGER_REPLY";

    if (presetKey === "FACEBOOK_COMMENT" && !fbCommentPrivateEnabled && !fbCommentPublicEnabled) {
      setErrorMessage("Enable at least Messenger Private Reply or Public Facebook Comment Reply");
      return;
    }

    if (actionType === "MESSENGER_REPLY" && !template.trim()) {
      setErrorMessage("Messenger reply message cannot be empty");
      return;
    }

    if (presetKey === "FACEBOOK_COMMENT" && fbCommentPrivateEnabled && !template.trim()) {
      setErrorMessage("Messenger private reply message cannot be empty when enabled");
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const selectedFbPage = connectedPages.find((p) => p.id === selectedPageRecordId);
    const effectivePostIds =
      presetKey === "FACEBOOK_COMMENT" && fbPostsScope === "SPECIFIC" ? selectedPostIds : [];

    const payload = {
      platform: "FACEBOOK" as const,
      facebookPageId: selectedPageRecordId || null,
      name: name.trim(),
      description: description.trim(),
      isActive,
      triggerConfig: {
        type: triggerType,
        pageId: selectedFbPage?.pageId || null,
        postId: effectivePostIds.length === 1 ? effectivePostIds[0] : null,
        postIds: effectivePostIds,
        postbackPayload: presetKey === "MESSENGER_POSTBACK" ? postbackPayload.trim() : undefined,
      },
      conditionConfig: {
        matchType:
          presetKey === "MESSENGER_DEFAULT" || presetKey === "MESSENGER_WELCOME"
            ? keywords.length > 0
              ? matchType
              : "ANY_COMMENT"
            : matchType,
        keywords: presetKey === "MESSENGER_DEFAULT" ? [] : keywords,
        excludedKeywords,
        caseSensitive,
        postId: effectivePostIds.length === 1 ? effectivePostIds[0] : null,
        postIds: effectivePostIds,
        conversationFilter,
      },
      actionConfig: {
        type: actionType,
        dmEnabled: presetKey === "FACEBOOK_COMMENT" ? fbCommentPrivateEnabled : true,
        template: template.trim(),
        publicReplyEnabled:
          presetKey === "FACEBOOK_COMMENT" ? fbCommentPublicEnabled : false,
        publicReplyTemplate:
          fbPublicReplies[0]?.trim() || "Thanks for commenting! Sent details via Messenger 📩",
        publicReplyTemplates: fbPublicReplies.map((r) => r.trim()).filter(Boolean),
        handoverTargetAppId:
          actionType === "HUMAN_HANDOVER" ? handoverTargetAppId.trim() : undefined,
        handoverNote: actionType === "HUMAN_HANDOVER" ? handoverNote.trim() : undefined,
      },
    };

    try {
      const isEdit = Boolean(initialData?.id);
      const url = isEdit ? `/api/workflows/${initialData?.id}` : "/api/workflows";
      const method = isEdit ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save Facebook workflow");

      setSuccessMessage("Facebook workflow saved!");
      if (!isEdit && data.workflow?.id) {
        setTimeout(() => router.push("/dashboard/workflows"), 700);
      }
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsSaving(false);
    }
  };

  const activePageLabel =
    connectedPages.find((p) => p.id === selectedPageRecordId)?.pageName ||
    connectedPages[0]?.pageName ||
    "roadfacing.com";

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#737373] mb-1">
            <Link href="/dashboard/workflows" className="hover:text-[#F5F5F5]">
              Workflows
            </Link>
            <span>/</span>
            <span className="text-[#60A5FA] font-mono">
              {initialData?.id ? "Edit Facebook Automation" : "New Facebook Automation"}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <FacebookIcon className="w-5 h-5 text-[#60A5FA]" />
            <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">
              Facebook Messenger &amp; Page Builder
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {initialData?.id && (
            <Link href={`/dashboard/playground?workflowId=${initialData.id}`}>
              <Button variant="outline" size="sm" leftIcon={<Zap className="w-3.5 h-3.5" />}>
                Test in Playground
              </Button>
            </Link>
          )}
          <Button
            variant="primary"
            size="sm"
            isLoading={isSaving}
            onClick={handleSave}
            leftIcon={<Save className="w-3.5 h-3.5" />}
          >
            Save Facebook Workflow
          </Button>
        </div>
      </div>

      {successMessage && (
        <div className="p-3.5 rounded-xl bg-[#064E3B]/30 border border-[#065F46] text-[#34D399] text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-[#7F1D1D]/30 border border-[#991B1B] text-[#F87171] text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          {/* Workflow Basics & Page Binding */}
          <Card>
            <CardHeader>
              <span className="text-xs font-mono uppercase tracking-wider text-[#A3A3A3]">
                Facebook Workflow Details
              </span>
              <button
                type="button"
                onClick={() => setIsActive(!isActive)}
                className="flex items-center gap-2 text-xs cursor-pointer"
              >
                <span className="text-[#737373]">Status:</span>
                <Badge variant={isActive ? "success" : "neutral"}>
                  {isActive ? "Active" : "Paused"}
                </Badge>
              </button>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Workflow Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Target Facebook Page
                  </label>
                  <select
                    value={selectedPageRecordId}
                    onChange={(e) => setSelectedPageRecordId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  >
                    <option value="">All Connected Pages in Workspace</option>
                    {connectedPages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.pageName} (ID: {p.pageId})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                />
              </div>
            </CardContent>
          </Card>

          {/* 1. Automation Mode / Trigger */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#172554] text-[#60A5FA] flex items-center justify-center text-xs font-mono">
                  1
                </span>
                <span className="text-sm font-semibold text-[#F5F5F5]">
                  Facebook Automation Type &amp; Trigger
                </span>
              </div>
              <Badge variant="mock" size="sm">FACEBOOK ONLY</Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {[
                  {
                    key: "MESSENGER_MESSAGE" as const,
                    title: "Messenger Keyword Bot",
                    desc: "Auto-reply to price, booking, location, timing",
                    icon: MessagesSquare,
                  },
                  {
                    key: "MESSENGER_WELCOME" as const,
                    title: "Welcome Message",
                    desc: "First message or Get Started postback",
                    icon: Sparkles,
                  },
                  {
                    key: "MESSENGER_DEFAULT" as const,
                    title: "Default Fallback",
                    desc: "Runs when no keyword workflow matches",
                    icon: MessagesSquare,
                  },
                  {
                    key: "MESSENGER_POSTBACK" as const,
                    title: "Button / Postback",
                    desc: "Matches Messenger button payloads",
                    icon: Zap,
                  },
                  {
                    key: "HUMAN_HANDOVER" as const,
                    title: "Human Handover",
                    desc: "Pass thread control to live Page Inbox",
                    icon: UserCheck,
                  },
                  {
                    key: "FACEBOOK_COMMENT" as const,
                    title: "FB Page Comment",
                    desc: "Public comment reply + Messenger private DM",
                    icon: MessageSquare,
                  },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const active = presetKey === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => applyPreset(opt.key)}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                          : "bg-[#111111] border-[#222222] text-[#A3A3A3] hover:border-[#333333]"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Icon className={`w-3.5 h-3.5 ${active ? "text-[#60A5FA]" : ""}`} />
                        <span>{opt.title}</span>
                      </div>
                      <p className="text-[11px] text-[#737373] mt-1 leading-snug">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>

              {presetKey === "MESSENGER_POSTBACK" && (
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Postback Payload Filter
                  </label>
                  <input
                    type="text"
                    value={postbackPayload}
                    onChange={(e) => setPostbackPayload(e.target.value)}
                    placeholder="e.g. GET_STARTED or PRICING_INQUIRY"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                  />
                </div>
              )}

              {presetKey === "FACEBOOK_COMMENT" && (
                <div className="space-y-3 pt-2 border-t border-[#1F1F1F]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={fbPostsScope === "ALL"}
                          onChange={() => setFbPostsScope("ALL")}
                        />
                        <span>All Page Posts</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={fbPostsScope === "SPECIFIC"}
                          onChange={() => setFbPostsScope("SPECIFIC")}
                        />
                        <span>Specific Facebook Page Posts</span>
                      </label>
                    </div>
                    {fbPostsScope === "SPECIFIC" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        isLoading={postsLoading}
                        onClick={handleLoadFbPosts}
                        leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                      >
                        Load Page Posts
                      </Button>
                    )}
                  </div>

                  {fbPostsScope === "SPECIFIC" && (
                    <div className="space-y-2.5">
                      {postsError && (
                        <div className="text-[11px] text-[#F87171]">{postsError}</div>
                      )}
                      {loadedFbPosts.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                          {loadedFbPosts.map((p) => {
                            const selected = selectedPostIds.includes(p.id);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => togglePostSelection(p.id)}
                                className={`p-2.5 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                                  selected
                                    ? "bg-[#0F172A] border-[#3B82F6]"
                                    : "bg-[#0A0A0A] border-[#222222]"
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-mono text-[10px] text-[#737373]">{p.id}</span>
                                  {selected && <Check className="w-3.5 h-3.5 text-[#60A5FA]" />}
                                </div>
                                <div className="text-[#F5F5F5] line-clamp-2 mt-1">
                                  {p.message || "Facebook Page Post (no caption)"}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={manualPostId}
                          onChange={(e) => setManualPostId(e.target.value)}
                          placeholder="Add Facebook Post ID manually (e.g. 871646052938222_123456)"
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            if (manualPostId.trim()) {
                              setSelectedPostIds(
                                Array.from(new Set([...selectedPostIds, manualPostId.trim()]))
                              );
                              setManualPostId("");
                            }
                          }}
                        >
                          Add Post ID
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* 2. Conditions & Keywords */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#172554] text-[#60A5FA] flex items-center justify-center text-xs font-mono">
                  2
                </span>
                <span className="text-sm font-semibold text-[#F5F5F5]">
                  Keywords &amp; Conversation Conditions
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {presetKey !== "FACEBOOK_COMMENT" && (
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                    Conversation Audience Condition
                  </label>
                  <select
                    value={conversationFilter}
                    onChange={(e) =>
                      setConversationFilter(
                        e.target.value as "ANY" | "FIRST_MESSAGE" | "RETURNING_USER"
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                  >
                    <option value="ANY">Any Messenger User (Default)</option>
                    <option value="FIRST_MESSAGE">First-Time Conversation Only</option>
                    <option value="RETURNING_USER">Returning Conversation Only</option>
                  </select>
                </div>
              )}

              {presetKey !== "MESSENGER_DEFAULT" && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex-1 min-w-[200px]">
                      <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                        Match Rule
                      </label>
                      <select
                        value={matchType}
                        onChange={(e) => setMatchType(e.target.value as MatchType)}
                        className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                      >
                        <option value="CONTAINS_ANY">CONTAINS_ANY — Any keyword matches</option>
                        <option value="CONTAINS_ALL">CONTAINS_ALL — Must contain all</option>
                        <option value="EXACT_MATCH">EXACT_MATCH — Exact message</option>
                        <option value="STARTS_WITH">STARTS_WITH — Starts with keyword</option>
                        <option value="REGEX">REGEX — Pattern match</option>
                        <option value="ANY_COMMENT">ANY — Match all incoming text</option>
                      </select>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-[#A3A3A3] pt-5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={caseSensitive}
                        onChange={(e) => setCaseSensitive(e.target.checked)}
                      />
                      <span>Case Sensitive (Aa)</span>
                    </label>
                  </div>

                  {matchType !== "ANY_COMMENT" && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {FACEBOOK_KEYWORD_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setKeywords(Array.from(new Set([...keywords, ...preset.keywords])))
                            }
                            className="px-2 py-1 rounded bg-[#141414] border border-[#262626] hover:border-[#404040] text-[11px] text-[#A3A3A3] hover:text-[#F5F5F5] cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={kwInput}
                          onChange={(e) => setKwInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addKeywords(kwInput);
                            }
                          }}
                          placeholder="Add keyword (e.g. price, location, booking, timing, contact, offers)"
                          className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => addKeywords(kwInput)}
                          leftIcon={<Plus className="w-3.5 h-3.5" />}
                        >
                          Add
                        </Button>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {keywords.map((kw) => (
                          <span
                            key={kw}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#172554]/50 border border-[#1E3A8A] text-xs text-[#BFDBFE]"
                          >
                            {kw}
                            <button
                              type="button"
                              onClick={() => setKeywords(keywords.filter((k) => k !== kw))}
                              className="hover:text-[#F87171] cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                  Excluded Keywords (Spam / Ignore Filter)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={excInput}
                    onChange={(e) => setExcInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addExcluded(excInput);
                      }
                    }}
                    placeholder="Add words to skip (e.g. spam, scam)"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => addExcluded(excInput)}
                  >
                    Exclude
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {excludedKeywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2D1414] border border-[#4B1E1E] text-[11px] text-[#FCA5A5]"
                    >
                      -{kw}
                      <button
                        type="button"
                        onClick={() =>
                          setExcludedKeywords(excludedKeywords.filter((k) => k !== kw))
                        }
                        className="cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* 3. Action Configuration */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#172554] text-[#60A5FA] flex items-center justify-center text-xs font-mono">
                  3
                </span>
                <span className="text-sm font-semibold text-[#F5F5F5]">
                  {presetKey === "HUMAN_HANDOVER"
                    ? "Human Handover Protocol Action"
                    : presetKey === "FACEBOOK_COMMENT"
                    ? "Separate Messenger Private DM & Facebook Comment Reply"
                    : "Facebook Messenger Reply Action"}
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {presetKey === "HUMAN_HANDOVER" && (
                <div className="p-4 rounded-xl bg-[#1C1608] border border-[#45310A] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#FDE68A] mb-1">
                        Receiver App ID (Page Inbox default: 263902037430900)
                      </label>
                      <input
                        type="text"
                        value={handoverTargetAppId}
                        onChange={(e) => setHandoverTargetAppId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#FDE68A] mb-1">
                        Handover Metadata Note
                      </label>
                      <input
                        type="text"
                        value={handoverNote}
                        onChange={(e) => setHandoverNote(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {presetKey === "FACEBOOK_COMMENT" && (
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#141414] border border-[#262626] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fbCommentPrivateEnabled}
                      onChange={(e) => setFbCommentPrivateEnabled(e.target.checked)}
                    />
                    <span>Send Messenger Private Reply (7-day Meta rule)</span>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#141414] border border-[#262626] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fbCommentPublicEnabled}
                      onChange={(e) => setFbCommentPublicEnabled(e.target.checked)}
                    />
                    <span>Post Public Comment Reply (POST /comment_id/comments)</span>
                  </label>
                </div>
              )}

              {(presetKey !== "FACEBOOK_COMMENT" || fbCommentPrivateEnabled) && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-[#D4D4D4]">
                      {presetKey === "HUMAN_HANDOVER"
                        ? "Optional Handoff Notice Sent Before Transfer"
                        : "Messenger Response Message"}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTemplate((t) => `${t} {{name}}`.trim())}
                        className="px-2 py-0.5 rounded bg-[#1A1A1A] border border-[#2B2B2B] text-[10px] font-mono text-[#60A5FA] cursor-pointer"
                      >
                        +&#123;&#123;name&#125;&#125;
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplate((t) => `${t} {{message}}`.trim())}
                        className="px-2 py-0.5 rounded bg-[#1A1A1A] border border-[#2B2B2B] text-[10px] font-mono text-[#60A5FA] cursor-pointer"
                      >
                        +&#123;&#123;message&#125;&#125;
                      </button>
                    </div>
                  </div>

                  {presetKey !== "HUMAN_HANDOVER" && (
                    <div className="flex flex-wrap gap-1.5">
                      {MESSENGER_TEMPLATE_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => setTemplate(p.template)}
                          className="px-2 py-1 rounded bg-[#141414] border border-[#262626] hover:border-[#404040] text-[11px] text-[#A3A3A3] hover:text-[#F5F5F5] cursor-pointer"
                        >
                          Use {p.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={4}
                    value={template}
                    onChange={(e) => setTemplate(e.target.value)}
                    placeholder="Enter automated Messenger response..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  />
                  <div className="text-[11px] font-mono text-[#737373] text-right">
                    {template.length} / {presetKey === "FACEBOOK_COMMENT" ? 1000 : 2000} characters
                  </div>
                </div>
              )}

              {presetKey === "FACEBOOK_COMMENT" && fbCommentPublicEnabled && (
                <div className="space-y-2 pt-3 border-t border-[#1F1F1F]">
                  <label className="block text-xs font-medium text-[#D4D4D4]">
                    Public Comment Reply Variations (randomly rotated)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={pubReplyInput}
                      onChange={(e) => setPubReplyInput(e.target.value)}
                      placeholder="Add variation (e.g. Sent you a Messenger DM!)"
                      className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (pubReplyInput.trim()) {
                          setFbPublicReplies([...fbPublicReplies, pubReplyInput.trim()]);
                          setPubReplyInput("");
                        }
                      }}
                    >
                      Add
                    </Button>
                  </div>
                  <div className="space-y-1.5">
                    {fbPublicReplies.map((r, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 rounded bg-[#141414] border border-[#222222] text-xs text-[#D4D4D4]"
                      >
                        <span className="truncate">{r}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setFbPublicReplies(fbPublicReplies.filter((_, i) => i !== idx))
                          }
                          className="text-[#737373] hover:text-[#F87171] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Live Facebook Messenger Preview Column */}
        <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
          <Card elevated className="border-[#262626]">
            <CardHeader>
              <div className="flex items-center gap-2">
                <FacebookIcon className="w-4 h-4 text-[#60A5FA]" />
                <span className="text-xs font-mono uppercase tracking-wider text-[#F5F5F5]">
                  Live {presetKey === "FACEBOOK_COMMENT" ? "FB Comment + DM" : "Messenger"} Preview
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="p-3 rounded-xl bg-[#0B0F17] border border-[#1E293B] space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-[#1E293B]">
                  <div className="w-7 h-7 rounded-full bg-[#1877F2] flex items-center justify-center text-white text-xs font-bold">
                    {activePageLabel.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-[#F5F5F5]">{activePageLabel}</div>
                    <div className="text-[10px] text-[#60A5FA]">Official Facebook Page</div>
                  </div>
                </div>

                {/* User Bubble */}
                <div className="flex justify-start">
                  <div className="max-w-[85%] px-3 py-2 rounded-2xl rounded-tl-xs bg-[#1E293B] text-xs text-[#E2E8F0]">
                    {presetKey === "MESSENGER_POSTBACK"
                      ? `[Tapped Button: ${postbackPayload || "GET_STARTED"}]`
                      : presetKey === "MESSENGER_DEFAULT"
                      ? "Hi, I have a general question about custom setup."
                      : presetKey === "HUMAN_HANDOVER"
                      ? "Can I speak with a human agent?"
                      : `Hi! What is the ${keywords[0] || "price"}?`}
                  </div>
                </div>

                {/* Comment Public Reply Preview */}
                {presetKey === "FACEBOOK_COMMENT" && fbCommentPublicEnabled && (
                  <div className="ml-4 p-2 rounded-lg bg-[#111827] border border-[#1E3A8A]/50 text-[11px] text-[#93C5FD]">
                    <span className="font-semibold">Public Reply:</span>{" "}
                    {fbPublicReplies[0] || "Sent details via Messenger 📩"}
                  </div>
                )}

                {/* Automated Page Reply Bubble */}
                {(presetKey !== "FACEBOOK_COMMENT" || fbCommentPrivateEnabled) && template.trim() && (
                  <div className="flex justify-end">
                    <div className="max-w-[85%] px-3 py-2 rounded-2xl rounded-tr-xs bg-[#1877F2] text-xs text-white leading-relaxed">
                      {template
                        .replace(/{{\s*(username|name)\s*}}/gi, "Alex")
                        .replace(/{{\s*(comment|message)\s*}}/gi, keywords[0] || "price")}
                    </div>
                  </div>
                )}

                {presetKey === "HUMAN_HANDOVER" && (
                  <div className="p-2 rounded-lg bg-[#45310A]/40 border border-[#78350F] text-[11px] text-[#FDE68A] text-center">
                    Thread Control Passed to App {handoverTargetAppId || "263902037430900"} — Bot Paused
                  </div>
                )}
              </div>

              <div className="text-[11px] text-[#737373] space-y-1">
                <div>• Isolated to FACEBOOK workflows only.</div>
                <div>• Respects Meta 24h Messenger &amp; 7-day Private Reply policy windows.</div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
