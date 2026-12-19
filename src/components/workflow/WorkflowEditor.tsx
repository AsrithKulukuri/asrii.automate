"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardHeader, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  ShieldAlert,
  Plus,
  X,
  Zap,
  Save,
  CheckCircle2,
  AlertCircle,
  Film,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Search,
  Check,
  ExternalLink,
  MessageSquare,
  Send,
  Sparkles,
} from "lucide-react";
import type { MatchType, PostRuleConfig } from "@/lib/engine/matcher";
import type { InstagramMediaItem } from "@/lib/meta/types";

export interface SelectedMediaSummary {
  id: string;
  caption?: string;
  mediaType?: string;
  mediaProductType?: string;
  thumbnailUrl?: string;
  permalink?: string;
}

export interface WorkflowEditorProps {
  initialData?: {
    id?: string;
    name: string;
    description?: string;
    isActive: boolean;
    triggerConfig: {
      type: string;
      postId?: string | null;
      postIds?: string[];
      selectedMedia?: SelectedMediaSummary[];
    };
    conditionConfig: {
      matchType: MatchType;
      keywords: string[];
      excludedKeywords: string[];
      caseSensitive: boolean;
      postId?: string | null;
      postIds?: string[];
      postRules?: PostRuleConfig[];
    };
    actionConfig: {
      type: string;
      dmEnabled?: boolean;
      template: string;
      publicReplyEnabled?: boolean;
      publicReplyTemplate?: string;
      publicReplyTemplates?: string[];
    };
  };
}

const KEYWORD_PRESETS: Array<{ label: string; keywords: string[] }> = [
  { label: "+ Price / Cost", keywords: ["price", "cost", "how much", "pricing"] },
  { label: "+ Link / DM", keywords: ["link", "send", "dm", "details"] },
  { label: "+ Location / Info", keywords: ["location", "info", "brochure", "map"] },
];

const DM_TEMPLATE_PRESETS: Array<{ label: string; template: string }> = [
  {
    label: "Pricing Info",
    template:
      "Hey {{username}}! Thanks for your interest. Pricing starts at $49/mo with full access. Let us know if you have any questions!",
  },
  {
    label: "Link / Details",
    template:
      "Hey {{username}}! Here are the complete details & link you asked for in your comment (\"{{comment}}\"). Reply here anytime if you need help!",
  },
  {
    label: "VIP Access",
    template:
      "Hey {{username}}! Welcome to our VIP early access list. Here is your private invite link—let us know what you think!",
  },
];

function MediaThumbnail({
  src,
  alt,
  mediaProductType,
  mediaType,
}: {
  src?: string;
  alt: string;
  mediaProductType?: string;
  mediaType?: string;
}) {
  const [broken, setBroken] = useState(false);
  const isReel = mediaProductType === "REELS";
  const isCarousel = mediaType === "CAROUSEL_ALBUM";

  if (!src || broken) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#141414] text-[#525252] gap-1">
        {isReel ? (
          <Film className="w-6 h-6" />
        ) : isCarousel ? (
          <Layers className="w-6 h-6" />
        ) : (
          <ImageIcon className="w-6 h-6" />
        )}
        <span className="text-[10px] font-mono uppercase">
          {isReel ? "REEL" : isCarousel ? "CAROUSEL" : "POST"}
        </span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      onError={() => setBroken(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function WorkflowEditor({ initialData }: WorkflowEditorProps) {
  const router = useRouter();

  const initialPostIds = useMemo(() => {
    const set = new Set<string>();
    for (const id of initialData?.triggerConfig?.postIds || []) {
      if (id?.trim()) set.add(id.trim());
    }
    for (const id of initialData?.conditionConfig?.postIds || []) {
      if (id?.trim()) set.add(id.trim());
    }
    if (initialData?.triggerConfig?.postId?.trim()) {
      set.add(initialData.triggerConfig.postId.trim());
    }
    if (initialData?.conditionConfig?.postId?.trim()) {
      set.add(initialData.conditionConfig.postId.trim());
    }
    return Array.from(set);
  }, [initialData]);

  const [name, setName] = useState(initialData?.name || "New Comment Automation");
  const [description, setDescription] = useState(
    initialData?.description || "Sends private DM and optional public comment reply on matched keywords"
  );
  const [isActive, setIsActive] = useState(initialData?.isActive ?? true);

  // Trigger & Selected Posts/Reels
  const [triggerScope, setTriggerScope] = useState<"ALL" | "SPECIFIC">(
    initialPostIds.length > 0 ? "SPECIFIC" : "ALL"
  );
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>(initialPostIds);
  const [selectedMediaMap, setSelectedMediaMap] = useState<Record<string, SelectedMediaSummary>>(() => {
    const map: Record<string, SelectedMediaSummary> = {};
    for (const item of initialData?.triggerConfig?.selectedMedia || []) {
      if (item?.id) map[item.id] = item;
    }
    return map;
  });
  const [manualPostIdInput, setManualPostIdInput] = useState("");

  // Instagram Media Browser State
  const [mediaItems, setMediaItems] = useState<InstagramMediaItem[]>([]);
  const [mediaAccountHandle, setMediaAccountHandle] = useState<string | null>(null);
  const [mediaConnected, setMediaConnected] = useState<boolean | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaNextCursor, setMediaNextCursor] = useState<string | null>(null);
  const [mediaFilter, setMediaFilter] = useState<"ALL" | "REELS" | "POSTS">("ALL");
  const [mediaSearch, setMediaSearch] = useState("");

  // Rule Scope Editing Tab ("DEFAULT" or specific postId)
  const [activeRuleTarget, setActiveRuleTarget] = useState<"DEFAULT" | string>("DEFAULT");

  // Default Condition State
  const [matchType, setMatchType] = useState<MatchType>(
    initialData?.conditionConfig?.matchType || "CONTAINS_ANY"
  );
  const [keywords, setKeywords] = useState<string[]>(
    initialData?.conditionConfig?.keywords || ["price", "cost", "info"]
  );
  const [excludedKeywords, setExcludedKeywords] = useState<string[]>(
    initialData?.conditionConfig?.excludedKeywords || ["spam", "fake"]
  );
  const [caseSensitive, setCaseSensitive] = useState(
    initialData?.conditionConfig?.caseSensitive || false
  );

  // Default Action State (Separate DM & Public Comment Reply)
  const [dmEnabled, setDmEnabled] = useState(
    initialData?.actionConfig?.dmEnabled !== false
  );
  const [actionTemplate, setActionTemplate] = useState(
    initialData?.actionConfig?.template ||
      "Hey {{username}}! Thanks for your interest. Pricing starts at $49/mo with full access. Let us know if you have any questions!"
  );
  const [publicReplyEnabled, setPublicReplyEnabled] = useState(
    initialData?.actionConfig?.publicReplyEnabled !== false
  );
  const [publicReplyTemplates, setPublicReplyTemplates] = useState<string[]>(() => {
    const arr = initialData?.actionConfig?.publicReplyTemplates;
    if (Array.isArray(arr) && arr.length > 0) return arr;
    if (initialData?.actionConfig?.publicReplyTemplate?.trim()) {
      return [initialData.actionConfig.publicReplyTemplate.trim()];
    }
    return ["Done! Sent you a DM 📩", "Check your inbox @{{username}}! ✨"];
  });

  // Per-Post/Reel Separate Rules Map
  const [postRulesMap, setPostRulesMap] = useState<Record<string, PostRuleConfig>>(() => {
    const map: Record<string, PostRuleConfig> = {};
    for (const rule of initialData?.conditionConfig?.postRules || []) {
      if (rule?.postId) {
        map[rule.postId] = {
          postId: rule.postId,
          enabled: rule.enabled !== false,
          matchType: rule.matchType || "CONTAINS_ANY",
          keywords: rule.keywords || [],
          excludedKeywords: rule.excludedKeywords || [],
          caseSensitive: Boolean(rule.caseSensitive),
          dmEnabled: rule.dmEnabled,
          dmTemplate: rule.dmTemplate,
          publicReplyEnabled: rule.publicReplyEnabled,
          publicReplyTemplates: rule.publicReplyTemplates,
        };
      }
    }
    return map;
  });

  // Input buffers for active rule tab
  const [currentKeywordInput, setCurrentKeywordInput] = useState("");
  const [currentExcludedInput, setCurrentExcludedInput] = useState("");
  const [currentPublicReplyInput, setCurrentPublicReplyInput] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadInstagramMedia = async (cursor?: string | null) => {
    setMediaLoading(true);
    setMediaError(null);
    try {
      const params = new URLSearchParams({ limit: "24" });
      if (cursor) params.set("after", cursor);
      const res = await fetch(`/api/meta/media?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load Instagram media");
      }
      setMediaConnected(Boolean(data.connected));
      setMediaAccountHandle(data.account?.igUsername || null);
      const incoming: InstagramMediaItem[] = Array.isArray(data.media) ? data.media : [];
      setMediaItems((prev) => {
        if (!cursor) return incoming;
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...incoming.filter((m) => !seen.has(m.id))];
      });
      setMediaNextCursor(data.nextCursor || null);

      // Enrich selectedMediaMap with fresh metadata if loaded
      setSelectedMediaMap((prev) => {
        const next = { ...prev };
        for (const item of incoming) {
          if (selectedPostIds.includes(item.id) || next[item.id]) {
            next[item.id] = {
              id: item.id,
              caption: item.caption,
              mediaType: item.media_type,
              mediaProductType: item.media_product_type,
              thumbnailUrl: item.thumbnail_url || item.media_url,
              permalink: item.permalink,
            };
          }
        }
        return next;
      });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : "Failed to load Instagram Posts & Reels");
    } finally {
      setMediaLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function initMedia() {
      if (triggerScope !== "SPECIFIC" || mediaItems.length > 0 || mediaConnected === false) {
        return;
      }
      try {
        const res = await fetch("/api/meta/media?limit=24");
        const data = await res.json();
        if (ignore) return;
        if (!res.ok) {
          setMediaError(data.error || "Failed to load media");
          return;
        }
        setMediaConnected(Boolean(data.connected));
        setMediaAccountHandle(data.account?.igUsername || null);
        const incoming: InstagramMediaItem[] = Array.isArray(data.media) ? data.media : [];
        setMediaItems(incoming);
        setMediaNextCursor(data.nextCursor || null);
      } catch {
        // user can click refresh manually
      }
    }
    initMedia();
    return () => {
      ignore = true;
    };
  }, [triggerScope, mediaItems.length, mediaConnected]);

  const togglePostSelection = (item: InstagramMediaItem) => {
    const exists = selectedPostIds.includes(item.id);
    if (exists) {
      setSelectedPostIds((prev) => prev.filter((id) => id !== item.id));
      if (activeRuleTarget === item.id) {
        setActiveRuleTarget("DEFAULT");
      }
    } else {
      setSelectedPostIds((prev) => [...prev, item.id]);
      setSelectedMediaMap((prev) => ({
        ...prev,
        [item.id]: {
          id: item.id,
          caption: item.caption,
          mediaType: item.media_type,
          mediaProductType: item.media_product_type,
          thumbnailUrl: item.thumbnail_url || item.media_url,
          permalink: item.permalink,
        },
      }));
    }
  };

  const handleAddManualPostId = () => {
    const id = manualPostIdInput.trim();
    if (!id) return;
    if (!selectedPostIds.includes(id)) {
      setSelectedPostIds((prev) => [...prev, id]);
    }
    setManualPostIdInput("");
  };

  const removeSelectedPost = (id: string) => {
    setSelectedPostIds((prev) => prev.filter((p) => p !== id));
    if (activeRuleTarget === id) {
      setActiveRuleTarget("DEFAULT");
    }
  };

  // Active Rule Accessors (either Shared Default or a specific Post/Reel custom rule)
  const activePostRule = activeRuleTarget !== "DEFAULT" ? postRulesMap[activeRuleTarget] : undefined;
  const isEditingCustomPostRule = activeRuleTarget !== "DEFAULT" && Boolean(activePostRule?.enabled);

  const toggleCustomRuleForPost = (postId: string, enable: boolean) => {
    if (!enable) {
      setPostRulesMap((prev) => {
        const next = { ...prev };
        if (next[postId]) {
          next[postId] = { ...next[postId], enabled: false };
        }
        return next;
      });
      return;
    }

    setPostRulesMap((prev) => {
      const existing = prev[postId];
      return {
        ...prev,
        [postId]: {
          postId,
          enabled: true,
          matchType: existing?.matchType || matchType,
          keywords: existing?.keywords?.length ? existing.keywords : [...keywords],
          excludedKeywords: existing?.excludedKeywords?.length
            ? existing.excludedKeywords
            : [...excludedKeywords],
          caseSensitive: existing?.caseSensitive ?? caseSensitive,
          dmEnabled: existing?.dmEnabled ?? dmEnabled,
          dmTemplate: existing?.dmTemplate ?? actionTemplate,
          publicReplyEnabled: existing?.publicReplyEnabled ?? publicReplyEnabled,
          publicReplyTemplates: existing?.publicReplyTemplates?.length
            ? existing.publicReplyTemplates
            : [...publicReplyTemplates],
        },
      };
    });
  };

  const copyDefaultToPostRule = (postId: string) => {
    setPostRulesMap((prev) => ({
      ...prev,
      [postId]: {
        postId,
        enabled: true,
        matchType,
        keywords: [...keywords],
        excludedKeywords: [...excludedKeywords],
        caseSensitive,
        dmEnabled,
        dmTemplate: actionTemplate,
        publicReplyEnabled,
        publicReplyTemplates: [...publicReplyTemplates],
      },
    }));
  };

  const updateCurrentPostRule = (patch: Partial<PostRuleConfig>) => {
    if (activeRuleTarget === "DEFAULT") return;
    setPostRulesMap((prev) => ({
      ...prev,
      [activeRuleTarget]: {
        ...(prev[activeRuleTarget] || {
          postId: activeRuleTarget,
          enabled: true,
          matchType,
          keywords: [],
          excludedKeywords: [],
          caseSensitive: false,
        }),
        ...patch,
      },
    }));
  };

  const curMatchType = isEditingCustomPostRule && activePostRule ? activePostRule.matchType : matchType;
  const curKeywords = (isEditingCustomPostRule && activePostRule ? activePostRule.keywords : keywords) || [];
  const curExcluded =
    (isEditingCustomPostRule && activePostRule ? activePostRule.excludedKeywords : excludedKeywords) || [];
  const curCaseSensitive =
    isEditingCustomPostRule && activePostRule ? Boolean(activePostRule.caseSensitive) : caseSensitive;
  const curDmEnabled =
    isEditingCustomPostRule && activePostRule
      ? activePostRule.dmEnabled ?? dmEnabled
      : dmEnabled;
  const curDmTemplate =
    isEditingCustomPostRule && activePostRule
      ? activePostRule.dmTemplate ?? actionTemplate
      : actionTemplate;
  const curPublicEnabled =
    isEditingCustomPostRule && activePostRule
      ? activePostRule.publicReplyEnabled ?? publicReplyEnabled
      : publicReplyEnabled;
  const curPublicTemplates =
    (isEditingCustomPostRule && activePostRule
      ? activePostRule.publicReplyTemplates
      : publicReplyTemplates) || [];

  const setCurMatchType = (val: MatchType) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ matchType: val });
    else setMatchType(val);
  };
  const setCurKeywords = (vals: string[]) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ keywords: vals });
    else setKeywords(vals);
  };
  const setCurExcluded = (vals: string[]) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ excludedKeywords: vals });
    else setExcludedKeywords(vals);
  };
  const setCurCaseSensitive = (val: boolean) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ caseSensitive: val });
    else setCaseSensitive(val);
  };
  const setCurDmEnabled = (val: boolean) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ dmEnabled: val });
    else setDmEnabled(val);
  };
  const setCurDmTemplate = (val: string) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ dmTemplate: val });
    else setActionTemplate(val);
  };
  const setCurPublicEnabled = (val: boolean) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ publicReplyEnabled: val });
    else setPublicReplyEnabled(val);
  };
  const setCurPublicTemplates = (vals: string[]) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ publicReplyTemplates: vals });
    else setPublicReplyTemplates(vals);
  };

  const handleAddKeyword = () => {
    const raw = currentKeywordInput.trim();
    if (!raw) return;
    // Allow comma-separated entry for fast adding
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const merged = Array.from(new Set([...curKeywords, ...parts]));
    setCurKeywords(merged);
    setCurrentKeywordInput("");
  };

  const handleAddPresetKeywords = (preset: string[]) => {
    setCurKeywords(Array.from(new Set([...curKeywords, ...preset])));
  };

  const handleAddExcluded = () => {
    const raw = currentExcludedInput.trim();
    if (!raw) return;
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    setCurExcluded(Array.from(new Set([...curExcluded, ...parts])));
    setCurrentExcludedInput("");
  };

  const handleAddPublicReply = () => {
    const val = currentPublicReplyInput.trim();
    if (!val) return;
    if (!curPublicTemplates.includes(val)) {
      setCurPublicTemplates([...curPublicTemplates, val]);
    }
    setCurrentPublicReplyInput("");
  };

  const updatePublicReplyAt = (idx: number, val: string) => {
    const next = [...curPublicTemplates];
    next[idx] = val;
    setCurPublicTemplates(next);
  };

  const removePublicReplyAt = (idx: number) => {
    setCurPublicTemplates(curPublicTemplates.filter((_, i) => i !== idx));
  };

  const filteredMedia = useMemo(() => {
    return mediaItems.filter((item) => {
      if (mediaFilter === "REELS" && item.media_product_type !== "REELS") return false;
      if (mediaFilter === "POSTS" && item.media_product_type === "REELS") return false;
      if (mediaSearch.trim()) {
        const q = mediaSearch.toLowerCase();
        return (
          item.id.toLowerCase().includes(q) ||
          (item.caption && item.caption.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [mediaItems, mediaFilter, mediaSearch]);

  const reelsCount = useMemo(
    () => mediaItems.filter((m) => m.media_product_type === "REELS").length,
    [mediaItems]
  );
  const postsCount = mediaItems.length - reelsCount;

  const handleSave = async () => {
    if (!name.trim()) {
      setErrorMessage("Workflow name cannot be empty");
      return;
    }
    if (triggerScope === "SPECIFIC" && selectedPostIds.length === 0) {
      setErrorMessage("Select at least one Post or Reel, or switch target scope to All Posts & Reels");
      return;
    }
    if (!dmEnabled && !publicReplyEnabled) {
      setErrorMessage("Enable at least Private DM Reply or Public Comment Reply");
      return;
    }
    if (dmEnabled && !actionTemplate.trim()) {
      setErrorMessage("Default Private DM message cannot be empty when DM Reply is enabled");
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const effectivePostIds = triggerScope === "SPECIFIC" ? selectedPostIds : [];
    const activePostRules =
      triggerScope === "SPECIFIC"
        ? effectivePostIds
            .map((id) => postRulesMap[id])
            .filter((r): r is PostRuleConfig => Boolean(r && r.enabled !== false))
        : [];

    const selectedMediaList = effectivePostIds.map(
      (id) => selectedMediaMap[id] || { id }
    );

    const payload = {
      name: name.trim(),
      description: description.trim(),
      isActive,
      triggerConfig: {
        type: "COMMENT_RECEIVED",
        postId: effectivePostIds.length === 1 ? effectivePostIds[0] : null,
        postIds: effectivePostIds,
        selectedMedia: selectedMediaList,
      },
      conditionConfig: {
        matchType,
        keywords,
        excludedKeywords,
        caseSensitive,
        postId: effectivePostIds.length === 1 ? effectivePostIds[0] : null,
        postIds: effectivePostIds,
        postRules: activePostRules,
      },
      actionConfig: {
        type: "PRIVATE_REPLY",
        dmEnabled,
        template: actionTemplate.trim(),
        publicReplyEnabled,
        publicReplyTemplate: publicReplyTemplates[0]?.trim() || "Done! Sent you a DM 📩",
        publicReplyTemplates: publicReplyTemplates.map((t) => t.trim()).filter(Boolean),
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
      if (!res.ok) {
        throw new Error(data.error || "Failed to save workflow");
      }

      setSuccessMessage("Workflow saved successfully!");
      if (!isEdit && data.workflow?.id) {
        router.push(`/dashboard/workflows/${data.workflow.id}`);
      }
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsSaving(false);
    }
  };

  const renderedDmPreview = (curDmTemplate || "")
    .replace(/{{\s*username\s*}}/gi, "alex_creator")
    .replace(/{{\s*comment\s*}}/gi, curKeywords[0] ? `Can you share ${curKeywords[0]}?` : "What is the price?");

  const renderedPublicPreview = (curPublicTemplates[0] || "Done! Sent you a DM 📩")
    .replace(/{{\s*username\s*}}/gi, "alex_creator")
    .replace(/{{\s*comment\s*}}/gi, curKeywords[0] || "price");

  const activeMediaLabel = (id: string) => {
    const meta = selectedMediaMap[id];
    const kind = meta?.mediaProductType === "REELS" ? "Reel" : "Post";
    if (meta?.caption) {
      const short = meta.caption.replace(/\s+/g, " ").slice(0, 26);
      return `${kind}: ${short}${meta.caption.length > 26 ? "…" : ""}`;
    }
    return `${kind} …${id.slice(-6)}`;
  };

  return (
    <div className="space-y-8 max-w-5xl">
      {/* Top Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard/workflows"
              className="text-xs text-[#737373] hover:text-[#F5F5F5] transition-colors font-mono"
            >
              Workflows
            </Link>
            <span className="text-[#404040]">/</span>
            <span className="text-xs text-[#A3A3A3] font-mono">
              {initialData?.id ? "Edit Workflow" : "New Automation"}
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5] mt-1">
            {initialData?.id ? name : "Workflow Builder"}
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {initialData?.id && (
            <Link href={`/dashboard/playground?workflowId=${initialData.id}`}>
              <Button size="sm" variant="outline" leftIcon={<Zap className="w-3.5 h-3.5" />}>
                Test in Playground
              </Button>
            </Link>
          )}
          <Button
            size="sm"
            variant="primary"
            isLoading={isSaving}
            onClick={handleSave}
            leftIcon={<Save className="w-3.5 h-3.5" />}
          >
            Save Workflow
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

      {/* Workflow Details Card */}
      <Card>
        <CardHeader>
          <span className="text-xs font-semibold text-[#A3A3A3] uppercase tracking-wider font-mono">
            Workflow Details
          </span>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#737373]">Status:</span>
            <button
              onClick={() => setIsActive(!isActive)}
              type="button"
              className="cursor-pointer"
            >
              <Badge variant={isActive ? "success" : "neutral"}>
                {isActive ? "Active" : "Paused"}
              </Badge>
            </button>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
              Workflow Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Price Inquiry Auto-Reply"
              className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
              Description (Optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief summary of what this workflow accomplishes"
              className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
            />
          </div>
        </CardContent>
      </Card>

      {/* Step 1: TRIGGER & VISUAL POST / REEL SELECTOR */}
      <Card className="border-l-4 border-l-[#F5F5F5]">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-md bg-[#222222] flex items-center justify-center text-xs font-bold text-[#F5F5F5]">
              1
            </div>
            <span className="text-sm font-semibold text-[#F5F5F5]">
              Trigger: Select Instagram Posts &amp; Reels
            </span>
          </div>
          <Badge variant="mock">
            {triggerScope === "ALL"
              ? "All Posts & Reels"
              : `${selectedPostIds.length} Selected`}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setTriggerScope("ALL");
                setActiveRuleTarget("DEFAULT");
              }}
              className={`p-3.5 rounded-xl border text-left transition-all ${
                triggerScope === "ALL"
                  ? "bg-[#1A1A1A] border-[#F5F5F5]"
                  : "bg-[#0E0E0E] border-[#222222] hover:border-[#333333]"
              }`}
            >
              <div className="text-xs font-semibold text-[#F5F5F5]">
                All current &amp; future Posts / Reels
              </div>
              <p className="text-[11px] text-[#737373] mt-1">
                Triggers automatically on every post, carousel, and reel on your connected account.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setTriggerScope("SPECIFIC")}
              className={`p-3.5 rounded-xl border text-left transition-all ${
                triggerScope === "SPECIFIC"
                  ? "bg-[#1A1A1A] border-[#F5F5F5]"
                  : "bg-[#0E0E0E] border-[#222222] hover:border-[#333333]"
              }`}
            >
              <div className="text-xs font-semibold text-[#F5F5F5]">
                Select Specific Posts &amp; Reels
              </div>
              <p className="text-[11px] text-[#737373] mt-1">
                Load your Instagram Reels &amp; Posts, select multiple items, and assign separate keywords &amp; replies per post.
              </p>
            </button>
          </div>

          {triggerScope === "SPECIFIC" && (
            <div className="space-y-4 pt-2 border-t border-[#1F1F1F]">
              {/* Selected Tray */}
              {selectedPostIds.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-[#A3A3A3]">
                      Selected Posts &amp; Reels ({selectedPostIds.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPostIds([]);
                        setActiveRuleTarget("DEFAULT");
                      }}
                      className="text-[11px] text-[#737373] hover:text-[#F87171]"
                    >
                      Clear All
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedPostIds.map((id) => {
                      const hasCustomRule = Boolean(postRulesMap[id]?.enabled);
                      return (
                        <div
                          key={id}
                          className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#2C2C2C] text-xs"
                        >
                          <span className="text-[#F5F5F5] font-medium">
                            {activeMediaLabel(id)}
                          </span>
                          {hasCustomRule && (
                            <Badge variant="success" size="sm">
                              Custom Rule
                            </Badge>
                          )}
                          <button
                            type="button"
                            onClick={() => removeSelectedPost(id)}
                            className="text-[#737373] hover:text-[#EF4444]"
                            title="Remove selection"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Media Picker Header & Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 p-1 rounded-lg bg-[#0A0A0A] border border-[#222222] self-start">
                  {(
                    [
                      { key: "ALL", label: `All (${mediaItems.length})` },
                      { key: "REELS", label: `Reels (${reelsCount})` },
                      { key: "POSTS", label: `Posts (${postsCount})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setMediaFilter(tab.key)}
                      className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors ${
                        mediaFilter === tab.key
                          ? "bg-[#222222] text-[#F5F5F5]"
                          : "text-[#737373] hover:text-[#A3A3A3]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 flex-1 sm:max-w-sm">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-[#737373] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={mediaSearch}
                      onChange={(e) => setMediaSearch(e.target.value)}
                      placeholder="Filter by caption or ID..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    isLoading={mediaLoading}
                    onClick={() => loadInstagramMedia()}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                  >
                    {mediaItems.length === 0 ? "Load Media" : "Refresh"}
                  </Button>
                </div>
              </div>

              {mediaAccountHandle && (
                <div className="text-[11px] font-mono text-[#737373]">
                  Loaded from connected account{" "}
                  <span className="text-[#34D399]">@{mediaAccountHandle}</span>. Click cards to select or unselect.
                </div>
              )}

              {mediaError && (
                <div className="p-3 rounded-lg bg-[#7F1D1D]/25 border border-[#991B1B] text-xs text-[#FCA5A5]">
                  {mediaError}
                </div>
              )}

              {mediaConnected === false && (
                <div className="p-4 rounded-xl bg-[#171410] border border-[#3A2B15] text-xs text-[#F59E0B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span>
                    Connect an Instagram Professional account to browse your live Reels &amp; Posts automatically.
                  </span>
                  <Link href="/dashboard/connect">
                    <Button size="sm" variant="secondary">
                      Connect Meta Account
                    </Button>
                  </Link>
                </div>
              )}

              {/* Visual Grid of Reels & Posts */}
              {filteredMedia.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[420px] overflow-y-auto pr-1">
                  {filteredMedia.map((item) => {
                    const isSelected = selectedPostIds.includes(item.id);
                    const isReel = item.media_product_type === "REELS";
                    return (
                      <div
                        key={item.id}
                        onClick={() => togglePostSelection(item)}
                        className={`group rounded-xl overflow-hidden border cursor-pointer transition-all flex flex-col ${
                          isSelected
                            ? "border-[#34D399] bg-[#0B1C16] ring-1 ring-[#34D399]/50"
                            : "border-[#222222] bg-[#121212] hover:border-[#3A3A3A]"
                        }`}
                      >
                        <div className="relative aspect-[4/3] bg-[#0A0A0A] overflow-hidden">
                          <MediaThumbnail
                            src={item.thumbnail_url || item.media_url}
                            alt={item.caption || item.id}
                            mediaProductType={item.media_product_type}
                            mediaType={item.media_type}
                          />

                          {/* Type Pill */}
                          <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 border border-white/10 text-[10px] font-mono text-[#F5F5F5] flex items-center gap-1">
                            {isReel ? (
                              <Film className="w-2.5 h-2.5 text-[#34D399]" />
                            ) : (
                              <ImageIcon className="w-2.5 h-2.5 text-[#A5B4FC]" />
                            )}
                            <span>{isReel ? "REEL" : item.media_type === "CAROUSEL_ALBUM" ? "CAROUSEL" : "POST"}</span>
                          </div>

                          {/* Checkmark */}
                          <div
                            className={`absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center border transition-colors ${
                              isSelected
                                ? "bg-[#34D399] border-[#34D399] text-[#0A0A0A]"
                                : "bg-black/60 border-white/30 text-transparent group-hover:border-white/70"
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        </div>

                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                          <p className="text-[11px] text-[#E5E5E5] line-clamp-2 leading-snug">
                            {item.caption || <span className="italic text-[#737373]">No caption</span>}
                          </p>
                          <div className="flex items-center justify-between text-[10px] font-mono text-[#737373]">
                            <span>💬 {item.comments_count ?? 0}</span>
                            <div className="flex items-center gap-1.5">
                              <span>…{item.id.slice(-5)}</span>
                              {item.permalink && (
                                <a
                                  href={item.permalink}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="hover:text-[#F5F5F5]"
                                  title="View on Instagram"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {mediaNextCursor && (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    isLoading={mediaLoading}
                    onClick={() => loadInstagramMedia(mediaNextCursor)}
                  >
                    Load More Posts &amp; Reels
                  </Button>
                </div>
              )}

              {/* Manual Post ID Fallback */}
              <div className="flex gap-2 items-center pt-1">
                <input
                  type="text"
                  value={manualPostIdInput}
                  onChange={(e) => setManualPostIdInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddManualPostId();
                    }
                  }}
                  placeholder="Or paste a Meta Post / Reel ID manually (e.g. 17923936227536837)"
                  className="flex-1 px-3 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleAddManualPostId}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add ID
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 2: KEYWORDS & PER-POST RULES */}
      <Card className="border-l-4 border-l-[#A3A3A3]">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-md bg-[#222222] flex items-center justify-center text-xs font-bold text-[#F5F5F5]">
              2
            </div>
            <span className="text-sm font-semibold text-[#F5F5F5]">
              Condition: Comment Keywords &amp; Per-Post Rules
            </span>
          </div>
          <span className="text-xs text-[#737373] font-mono">
            {isEditingCustomPostRule
              ? `Custom Rule (${activeMediaLabel(activeRuleTarget)})`
              : `Shared Default • ${curMatchType}`}
          </span>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Per-Post Rule Switcher when specific posts/reels are selected */}
          {triggerScope === "SPECIFIC" && selectedPostIds.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#0E0E0E] border border-[#242424] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-[#F5F5F5]">
                    Configure Separate Keywords &amp; Replies Per Post / Reel
                  </span>
                  <p className="text-[11px] text-[#737373]">
                    Select any Post or Reel below to override keywords, DM text, and public replies specifically for that item.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setActiveRuleTarget("DEFAULT")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    activeRuleTarget === "DEFAULT"
                      ? "bg-[#F5F5F5] text-[#0A0A0A] border-[#F5F5F5]"
                      : "bg-[#141414] text-[#D4D4D4] border-[#2B2B2B] hover:border-[#404040]"
                  }`}
                >
                  Shared Default Rule
                </button>
                {selectedPostIds.map((id) => {
                  const isCustom = Boolean(postRulesMap[id]?.enabled);
                  const isActiveTab = activeRuleTarget === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setActiveRuleTarget(id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 ${
                        isActiveTab
                          ? "bg-[#065F46] text-[#ECFDF5] border-[#34D399]"
                          : "bg-[#141414] text-[#D4D4D4] border-[#2B2B2B] hover:border-[#404040]"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isCustom ? "bg-[#34D399]" : "bg-[#525252]"
                        }`}
                      />
                      <span>{activeMediaLabel(id)}</span>
                      {isCustom && <span className="text-[10px] font-mono opacity-80">(Custom)</span>}
                    </button>
                  );
                })}
              </div>

              {activeRuleTarget !== "DEFAULT" && (
                <div className="pt-2 border-t border-[#1E1E1E] flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs text-[#F5F5F5] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isEditingCustomPostRule}
                      onChange={(e) => toggleCustomRuleForPost(activeRuleTarget, e.target.checked)}
                      className="accent-[#34D399]"
                    />
                    <span>
                      Enable custom keywords &amp; reply messages for{" "}
                      <strong className="font-mono">{activeMediaLabel(activeRuleTarget)}</strong>
                    </span>
                  </label>

                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => copyDefaultToPostRule(activeRuleTarget)}
                  >
                    Copy from Shared Default
                  </Button>
                </div>
              )}
            </div>
          )}

          {activeRuleTarget !== "DEFAULT" && !isEditingCustomPostRule ? (
            <div className="p-4 rounded-xl bg-[#141414] border border-[#242424] text-xs text-[#A3A3A3] flex items-center justify-between gap-4">
              <span>
                This Post/Reel currently inherits the <strong>Shared Default Rule</strong>. Check the box above to give it its own keywords, DM message, and public comment reply.
              </span>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => toggleCustomRuleForPost(activeRuleTarget, true)}
              >
                Customize Now
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                  Match Rule
                </label>
                <select
                  value={curMatchType}
                  onChange={(e) => setCurMatchType(e.target.value as MatchType)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                >
                  <option value="CONTAINS_ANY">CONTAINS_ANY — Matches if comment contains any keyword</option>
                  <option value="CONTAINS_ALL">CONTAINS_ALL — Matches only if comment has all keywords</option>
                  <option value="EXACT_MATCH">EXACT_MATCH — Matches if comment is identical to keyword</option>
                  <option value="STARTS_WITH">STARTS_WITH — Matches if comment begins with keyword</option>
                  <option value="REGEX">REGEX — Regular expression pattern matching</option>
                  <option value="ANY_COMMENT">ANY_COMMENT — Trigger on every comment without filtering</option>
                </select>
              </div>

              {curMatchType !== "ANY_COMMENT" && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-medium text-[#D4D4D4]">
                      Target Keywords / Phrases
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {KEYWORD_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => handleAddPresetKeywords(p.keywords)}
                          className="px-2 py-0.5 rounded bg-[#181818] border border-[#2B2B2B] hover:border-[#404040] text-[11px] font-mono text-[#A3A3A3] hover:text-[#F5F5F5]"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2 mb-2">
                    <input
                      type="text"
                      value={currentKeywordInput}
                      onChange={(e) => setCurrentKeywordInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddKeyword();
                        }
                      }}
                      placeholder="Type keyword(s) (comma-separated allowed) and press Enter"
                      className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={handleAddKeyword}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      Add
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-1.5 min-h-[34px] p-2 rounded-lg bg-[#0A0A0A] border border-[#1F1F1F]">
                    {curKeywords.map((kw) => (
                      <span
                        key={kw}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1C1C1C] border border-[#2E2E2E] text-xs font-mono text-[#F5F5F5]"
                      >
                        <span>{kw}</span>
                        <button
                          type="button"
                          onClick={() => setCurKeywords(curKeywords.filter((k) => k !== kw))}
                          className="hover:text-[#EF4444] transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    {curKeywords.length === 0 && (
                      <span className="text-xs text-[#737373] italic">
                        No keywords added yet (empty list matches any comment).
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Spam Filter: Excluded Keywords */}
              <div>
                <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                  Excluded Keywords (Spam &amp; Bot Protection)
                </label>
                <div className="flex gap-2 mb-2">
                  <input
                    type="text"
                    value={currentExcludedInput}
                    onChange={(e) => setCurrentExcludedInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddExcluded();
                      }
                    }}
                    placeholder="e.g. spam, scam, fake, promo"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleAddExcluded}
                  >
                    Add Excluded
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5 min-h-[28px] p-2 rounded-lg bg-[#0A0A0A] border border-[#1F1F1F]">
                  {curExcluded.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#241414] border border-[#3E1D1D] text-xs font-mono text-[#F87171]"
                    >
                      <span>{kw}</span>
                      <button
                        type="button"
                        onClick={() => setCurExcluded(curExcluded.filter((k) => k !== kw))}
                        className="hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="pt-1 flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-[#A3A3A3] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={curCaseSensitive}
                    onChange={(e) => setCurCaseSensitive(e.target.checked)}
                    className="accent-white"
                  />
                  <span>Case-sensitive keyword matching</span>
                </label>
                {curCaseSensitive && (
                  <span className="text-[11px] text-[#F59E0B]">
                    Exact casing required (&quot;Price&quot; will not match &quot;price&quot;).
                  </span>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Step 3: SEPARATE PRIVATE DM REPLY & PUBLIC COMMENT REPLY */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 3A: Private DM Reply */}
        <Card className="border-l-4 border-l-[#34D399]">
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="w-6 h-6 rounded-md bg-[#064E3B] flex items-center justify-center text-xs font-bold text-[#34D399]">
                <Send className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="text-sm font-semibold text-[#F5F5F5] block">
                  Private DM Reply
                </span>
                <span className="text-[11px] text-[#737373]">
                  Sent privately to commenter&apos;s Instagram Inbox
                </span>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={curDmEnabled}
                onChange={(e) => setCurDmEnabled(e.target.checked)}
                className="accent-[#34D399]"
              />
              <Badge variant={curDmEnabled ? "live" : "neutral"}>
                {curDmEnabled ? "Enabled" : "Disabled"}
              </Badge>
            </label>
          </CardHeader>
          <CardContent className="space-y-4">
            {!curDmEnabled ? (
              <div className="p-4 rounded-lg bg-[#141414] border border-[#222222] text-xs text-[#737373]">
                Private DM Reply is disabled for this rule. Only the Public Comment Reply below will be posted.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {DM_TEMPLATE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setCurDmTemplate(preset.template)}
                        className="px-2 py-0.5 rounded bg-[#181818] border border-[#2B2B2B] hover:border-[#404040] text-[11px] font-mono text-[#A3A3A3] hover:text-[#F5F5F5] flex items-center gap-1"
                      >
                        <Sparkles className="w-2.5 h-2.5 text-[#34D399]" />
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1 text-[11px] text-[#A3A3A3]">
                    <button
                      type="button"
                      onClick={() => setCurDmTemplate(`${curDmTemplate} {{username}}`.trimStart())}
                      className="px-1.5 py-0.5 rounded bg-[#1C1C1C] border border-[#2E2E2E] hover:text-[#F5F5F5] font-mono text-[11px]"
                    >
                      +&#123;&#123;username&#125;&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurDmTemplate(`${curDmTemplate} {{comment}}`.trimStart())}
                      className="px-1.5 py-0.5 rounded bg-[#1C1C1C] border border-[#2E2E2E] hover:text-[#F5F5F5] font-mono text-[11px]"
                    >
                      +&#123;&#123;comment&#125;&#125;
                    </button>
                  </div>
                </div>

                <textarea
                  rows={5}
                  value={curDmTemplate}
                  onChange={(e) => setCurDmTemplate(e.target.value)}
                  placeholder="Write your private DM reply here..."
                  className="w-full p-3 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] leading-relaxed focus:outline-none focus:border-[#34D399]"
                />

                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-[#737373]">Meta limit: 1 DM per comment within 7 days</span>
                  <span className={curDmTemplate.length > 1000 ? "text-[#EF4444]" : "text-[#737373]"}>
                    {curDmTemplate.length} / 1000 chars
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* 3B: Public Comment Reply */}
        <Card className="border-l-4 border-l-[#60A5FA]">
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="w-6 h-6 rounded-md bg-[#1E3A5F] flex items-center justify-center text-xs font-bold text-[#60A5FA]">
                <MessageSquare className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="text-sm font-semibold text-[#F5F5F5] block">
                  Public Comment Reply
                </span>
                <span className="text-[11px] text-[#737373]">
                  Posted publicly under the user&apos;s Instagram comment
                </span>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={curPublicEnabled}
                onChange={(e) => setCurPublicEnabled(e.target.checked)}
                className="accent-[#60A5FA]"
              />
              <Badge variant={curPublicEnabled ? "success" : "neutral"}>
                {curPublicEnabled ? "Enabled" : "Disabled"}
              </Badge>
            </label>
          </CardHeader>
          <CardContent className="space-y-4">
            {!curPublicEnabled ? (
              <div className="p-4 rounded-lg bg-[#141414] border border-[#222222] text-xs text-[#737373]">
                Public comment acknowledgement is disabled. Only the Private DM Reply will be sent.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-[11px] text-[#A3A3A3]">
                  <span>Reply variations (randomly rotated when &gt; 1):</span>
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPublicReplyInput((prev) => `${prev} @{{username}}`.trimStart())
                    }
                    className="px-1.5 py-0.5 rounded bg-[#1C1C1C] border border-[#2E2E2E] hover:text-[#F5F5F5] font-mono text-[11px]"
                  >
                    +&#123;&#123;username&#125;&#125;
                  </button>
                </div>

                <div className="space-y-2">
                  {curPublicTemplates.map((replyText, idx) => (
                    <div key={idx} className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={replyText}
                        onChange={(e) => updatePublicReplyAt(idx, e.target.value)}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#60A5FA]"
                      />
                      <button
                        type="button"
                        onClick={() => removePublicReplyAt(idx)}
                        className="p-1.5 rounded-lg bg-[#141414] border border-[#242424] text-[#737373] hover:text-[#EF4444]"
                        title="Remove variation"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={currentPublicReplyInput}
                    onChange={(e) => setCurrentPublicReplyInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddPublicReply();
                      }
                    }}
                    placeholder="Add another public reply variation (e.g. Just DM'd you!)"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#60A5FA]"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleAddPublicReply}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add
                  </Button>
                </div>

                <p className="text-[11px] text-[#737373]">
                  Adding multiple variations helps keep comment replies natural and avoids repetitive spam signals on Instagram.
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Split Preview: Instagram Comment Thread + Instagram DM */}
      <Card>
        <CardHeader>
          <span className="text-xs font-semibold text-[#A3A3A3] uppercase tracking-wider font-mono">
            Live Instagram Preview{" "}
            {isEditingCustomPostRule ? `— ${activeMediaLabel(activeRuleTarget)}` : "— Shared Default"}
          </span>
          <Badge variant="mock">Comment + DM Split View</Badge>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Comment Thread Preview */}
          <div className="p-4 rounded-xl bg-[#0A0A0A] border border-[#222222] space-y-3">
            <div className="text-[11px] font-mono uppercase text-[#60A5FA]">
              1. Public Comment Thread
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5">
                <div className="w-6 h-6 rounded-full bg-[#222222] shrink-0 flex items-center justify-center text-[10px] font-bold">
                  A
                </div>
                <div>
                  <span className="font-semibold text-[#F5F5F5]">alex_creator</span>{" "}
                  <span className="text-[#D4D4D4]">
                    {curKeywords[0] ? `Can you share ${curKeywords[0]}?` : "What is the price?"}
                  </span>
                </div>
              </div>

              {curPublicEnabled ? (
                <div className="flex items-start gap-2.5 pl-6 border-l border-[#262626] ml-3">
                  <div className="w-5 h-5 rounded-full bg-[#065F46] text-[#34D399] shrink-0 flex items-center justify-center text-[9px] font-bold">
                    Y
                  </div>
                  <div>
                    <span className="font-semibold text-[#F5F5F5]">
                      {mediaAccountHandle || "your_account"}
                    </span>{" "}
                    <span className="text-[#E5E5E5]">{renderedPublicPreview}</span>
                  </div>
                </div>
              ) : (
                <div className="pl-8 text-[11px] italic text-[#737373]">
                  (No public comment reply — disabled)
                </div>
              )}
            </div>
          </div>

          {/* DM Preview */}
          <div className="p-4 rounded-xl bg-[#0A0A0A] border border-[#222222] space-y-3">
            <div className="text-[11px] font-mono uppercase text-[#34D399]">
              2. Private Instagram DM
            </div>
            {curDmEnabled ? (
              <div className="flex justify-end">
                <div className="max-w-[90%] px-3.5 py-2.5 rounded-2xl rounded-br-sm bg-[#1A2E26] border border-[#065F46] text-xs text-[#ECFDF5] leading-relaxed whitespace-pre-wrap">
                  {renderedDmPreview}
                </div>
              </div>
            ) : (
              <div className="text-[11px] italic text-[#737373]">
                (No private DM — disabled)
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Meta Compliance & Policy Card */}
      <Card elevated className="border-[#382810] bg-[#14110C]">
        <CardContent className="p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#F59E0B] text-xs font-semibold">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Official Meta Instagram Messaging Policies Enforced</span>
          </div>
          <ul className="text-xs text-[#D97706] space-y-1.5 list-disc list-inside">
            <li>
              <strong>One private reply limit:</strong> Meta strictly allows only 1 private DM reply per comment.
            </li>
            <li>
              <strong>7-day window:</strong> Private replies can only be sent within 7 days of comment creation.
            </li>
            <li>
              <strong>Public comment replies:</strong> Executed cleanly without impacting private DM delivery if comment reply permissions/restrictions differ.
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
