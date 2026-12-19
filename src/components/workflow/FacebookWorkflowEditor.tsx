"use client";

import React, { useEffect, useMemo, useState } from "react";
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
  Film,
  Image as ImageIcon,
  Video,
  Search,
  ExternalLink,
} from "lucide-react";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import type { MatchType, PostRuleConfig } from "@/lib/engine/matcher";
import type { FacebookPostItem } from "@/lib/meta/facebook/types";

export interface SelectedFbMediaSummary {
  id: string;
  caption?: string;
  mediaType?: string;
  mediaProductType?: string;
  thumbnailUrl?: string;
  permalink?: string;
}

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
    selectedMedia?: SelectedFbMediaSummary[];
    postbackPayload?: string;
  };
  conditionConfig: {
    matchType?: MatchType;
    keywords?: string[];
    excludedKeywords?: string[];
    caseSensitive?: boolean;
    postId?: string | null;
    postIds?: string[];
    postRules?: PostRuleConfig[];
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

function FacebookMediaThumbnail({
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
  const isReel = mediaProductType === "REELS" || mediaType === "REEL";
  const isVideo = mediaType === "VIDEO";

  if (!src || broken) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0D1322] text-[#64748B] gap-1">
        {isReel ? (
          <Film className="w-6 h-6 text-[#60A5FA]" />
        ) : isVideo ? (
          <Video className="w-6 h-6 text-[#93C5FD]" />
        ) : (
          <ImageIcon className="w-6 h-6" />
        )}
        <span className="text-[10px] font-mono uppercase">
          {isReel ? "FB REEL" : isVideo ? "VIDEO" : mediaType || "POST"}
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

  const initialPostIds = useMemo(() => {
    const set = new Set<string>();
    for (const id of initialData?.triggerConfig?.postIds || []) if (id?.trim()) set.add(id.trim());
    for (const id of initialData?.conditionConfig?.postIds || []) if (id?.trim()) set.add(id.trim());
    if (initialData?.triggerConfig?.postId?.trim()) set.add(initialData.triggerConfig.postId.trim());
    if (initialData?.conditionConfig?.postId?.trim()) set.add(initialData.conditionConfig.postId.trim());
    return Array.from(set);
  }, [initialData]);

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

  // Trigger / Postback / Posts & Reels Scope
  const [postbackPayload, setPostbackPayload] = useState(
    initialData?.triggerConfig?.postbackPayload || "GET_STARTED"
  );
  const [fbPostsScope, setFbPostsScope] = useState<"ALL" | "SPECIFIC">(
    initialPostIds.length > 0 ? "SPECIFIC" : "ALL"
  );
  const [selectedPostIds, setSelectedPostIds] = useState<string[]>(initialPostIds);
  const [selectedMediaMap, setSelectedMediaMap] = useState<Record<string, SelectedFbMediaSummary>>(
    () => {
      const map: Record<string, SelectedFbMediaSummary> = {};
      for (const item of initialData?.triggerConfig?.selectedMedia || []) {
        if (item?.id) map[item.id] = item;
      }
      return map;
    }
  );
  const [loadedFbPosts, setLoadedFbPosts] = useState<FacebookPostItem[]>([]);
  const [fbMediaConnected, setFbMediaConnected] = useState<boolean | null>(null);
  const [fbMediaPageName, setFbMediaPageName] = useState<string | null>(null);
  const [fbMediaNextCursor, setFbMediaNextCursor] = useState<string | null>(null);
  const [fbMediaFilter, setFbMediaFilter] = useState<"ALL" | "REELS" | "POSTS">("ALL");
  const [fbMediaSearch, setFbMediaSearch] = useState("");
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [manualPostId, setManualPostId] = useState("");

  // Active rule tab: Shared Default vs specific Post/Reel override
  const [activeRuleTarget, setActiveRuleTarget] = useState<"DEFAULT" | string>("DEFAULT");

  // Default Condition config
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

  // Default Action config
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

  // Per-Post / Per-Reel separate rules map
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

  const handleLoadFbPosts = async (cursor?: string | null) => {
    setPostsLoading(true);
    setPostsError(null);
    try {
      const params = new URLSearchParams({ limit: "24" });
      if (selectedPageRecordId) params.set("facebookPageId", selectedPageRecordId);
      if (cursor) params.set("after", cursor);
      const res = await fetch(`/api/meta/facebook/media?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load Page posts & reels");
      setFbMediaConnected(Boolean(data.connected));
      setFbMediaPageName(data.page?.pageName || null);
      if (!data.connected) {
        setPostsError("Connect a Facebook Page first to browse its Page Posts & Reels.");
        return;
      }
      const incoming: FacebookPostItem[] = Array.isArray(data.posts) ? data.posts : [];
      setLoadedFbPosts((prev) => {
        if (!cursor) return incoming;
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...incoming.filter((m) => !seen.has(m.id))];
      });
      setFbMediaNextCursor(data.nextCursor || null);

      setSelectedMediaMap((prev) => {
        const next = { ...prev };
        for (const item of incoming) {
          if (selectedPostIds.includes(item.id) || next[item.id]) {
            next[item.id] = {
              id: item.id,
              caption: item.message,
              mediaType: item.mediaType,
              mediaProductType: item.mediaProductType,
              thumbnailUrl: item.pictureUrl,
              permalink: item.permalinkUrl,
            };
          }
        }
        return next;
      });
    } catch (err) {
      setPostsError((err as Error).message);
    } finally {
      setPostsLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function autoLoadMedia() {
      if (
        presetKey !== "FACEBOOK_COMMENT" ||
        fbPostsScope !== "SPECIFIC" ||
        loadedFbPosts.length > 0 ||
        fbMediaConnected === false
      ) {
        return;
      }
      try {
        const params = new URLSearchParams({ limit: "24" });
        if (selectedPageRecordId) params.set("facebookPageId", selectedPageRecordId);
        const res = await fetch(`/api/meta/facebook/media?${params.toString()}`);
        const data = await res.json();
        if (ignore) return;
        if (!res.ok) {
          setPostsError(data.error || "Failed to load Page posts & reels");
          return;
        }
        setFbMediaConnected(Boolean(data.connected));
        setFbMediaPageName(data.page?.pageName || null);
        const incoming: FacebookPostItem[] = Array.isArray(data.posts) ? data.posts : [];
        setLoadedFbPosts(incoming);
        setFbMediaNextCursor(data.nextCursor || null);
      } catch {
        // User can click Refresh manually
      }
    }
    autoLoadMedia();
    return () => {
      ignore = true;
    };
  }, [presetKey, fbPostsScope, selectedPageRecordId, loadedFbPosts.length, fbMediaConnected]);

  const applyPreset = (key: FbAutomationPresetKey) => {
    setPresetKey(key);
    setErrorMessage(null);
    if (key !== "FACEBOOK_COMMENT") {
      setActiveRuleTarget("DEFAULT");
    }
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
          setDescription("Replies publicly on Page Posts & Reels and/or privately via Messenger");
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

  const togglePostSelection = (item: FacebookPostItem) => {
    const exists = selectedPostIds.includes(item.id);
    if (exists) {
      setSelectedPostIds((prev) => prev.filter((p) => p !== item.id));
      if (activeRuleTarget === item.id) {
        setActiveRuleTarget("DEFAULT");
      }
    } else {
      setSelectedPostIds((prev) => [...prev, item.id]);
      setSelectedMediaMap((prev) => ({
        ...prev,
        [item.id]: {
          id: item.id,
          caption: item.message,
          mediaType: item.mediaType,
          mediaProductType: item.mediaProductType,
          thumbnailUrl: item.pictureUrl,
          permalink: item.permalinkUrl,
        },
      }));
    }
  };

  const removeSelectedPost = (id: string) => {
    setSelectedPostIds((prev) => prev.filter((p) => p !== id));
    if (activeRuleTarget === id) {
      setActiveRuleTarget("DEFAULT");
    }
  };

  const handleAddManualPostId = () => {
    const id = manualPostId.trim();
    if (!id) return;
    if (!selectedPostIds.includes(id)) {
      setSelectedPostIds((prev) => [...prev, id]);
    }
    setManualPostId("");
  };

  // Active Rule Accessors (Shared Default vs specific Post/Reel rule)
  const isCommentCustomScope =
    presetKey === "FACEBOOK_COMMENT" && fbPostsScope === "SPECIFIC" && activeRuleTarget !== "DEFAULT";
  const activePostRule = isCommentCustomScope ? postRulesMap[activeRuleTarget] : undefined;
  const isEditingCustomPostRule = isCommentCustomScope && Boolean(activePostRule?.enabled);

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
          dmEnabled: existing?.dmEnabled ?? fbCommentPrivateEnabled,
          dmTemplate: existing?.dmTemplate ?? template,
          publicReplyEnabled: existing?.publicReplyEnabled ?? fbCommentPublicEnabled,
          publicReplyTemplates: existing?.publicReplyTemplates?.length
            ? existing.publicReplyTemplates
            : [...fbPublicReplies],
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
        dmEnabled: fbCommentPrivateEnabled,
        dmTemplate: template,
        publicReplyEnabled: fbCommentPublicEnabled,
        publicReplyTemplates: [...fbPublicReplies],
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

  const curMatchType =
    isEditingCustomPostRule && activePostRule ? activePostRule.matchType : matchType;
  const curKeywords =
    (isEditingCustomPostRule && activePostRule ? activePostRule.keywords : keywords) || [];
  const curExcluded =
    (isEditingCustomPostRule && activePostRule
      ? activePostRule.excludedKeywords
      : excludedKeywords) || [];
  const curCaseSensitive =
    isEditingCustomPostRule && activePostRule ? Boolean(activePostRule.caseSensitive) : caseSensitive;
  const curDmEnabled =
    isEditingCustomPostRule && activePostRule
      ? activePostRule.dmEnabled ?? fbCommentPrivateEnabled
      : fbCommentPrivateEnabled;
  const curDmTemplate =
    isEditingCustomPostRule && activePostRule
      ? activePostRule.dmTemplate ?? template
      : template;
  const curPublicEnabled =
    isEditingCustomPostRule && activePostRule
      ? activePostRule.publicReplyEnabled ?? fbCommentPublicEnabled
      : fbCommentPublicEnabled;
  const curPublicTemplates =
    (isEditingCustomPostRule && activePostRule
      ? activePostRule.publicReplyTemplates
      : fbPublicReplies) || [];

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
    else setFbCommentPrivateEnabled(val);
  };
  const setCurDmTemplate = (val: string) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ dmTemplate: val });
    else setTemplate(val);
  };
  const setCurPublicEnabled = (val: boolean) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ publicReplyEnabled: val });
    else setFbCommentPublicEnabled(val);
  };
  const setCurPublicTemplates = (vals: string[]) => {
    if (isEditingCustomPostRule) updateCurrentPostRule({ publicReplyTemplates: vals });
    else setFbPublicReplies(vals);
  };

  const addKeywords = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      setCurKeywords(Array.from(new Set([...curKeywords, ...parts])));
    }
    setKwInput("");
  };

  const addExcluded = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      setCurExcluded(Array.from(new Set([...curExcluded, ...parts])));
    }
    setExcInput("");
  };

  const filteredFbMedia = useMemo(() => {
    return loadedFbPosts.filter((item) => {
      const isReel = item.mediaProductType === "REELS" || item.mediaType === "REEL";
      if (fbMediaFilter === "REELS" && !isReel) return false;
      if (fbMediaFilter === "POSTS" && isReel) return false;
      if (fbMediaSearch.trim()) {
        const q = fbMediaSearch.toLowerCase();
        return (
          item.id.toLowerCase().includes(q) ||
          (item.message && item.message.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [loadedFbPosts, fbMediaFilter, fbMediaSearch]);

  const fbReelsCount = useMemo(
    () =>
      loadedFbPosts.filter((m) => m.mediaProductType === "REELS" || m.mediaType === "REEL")
        .length,
    [loadedFbPosts]
  );
  const fbPostsCount = loadedFbPosts.length - fbReelsCount;

  const activeMediaLabel = (id: string) => {
    const meta = selectedMediaMap[id];
    const kind = meta?.mediaProductType === "REELS" || meta?.mediaType === "REEL" ? "Reel" : "Post";
    if (meta?.caption) {
      const short = meta.caption.replace(/\s+/g, " ").slice(0, 26);
      return `${kind}: ${short}${meta.caption.length > 26 ? "…" : ""}`;
    }
    return `${kind} …${id.slice(-6)}`;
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

    if (presetKey === "FACEBOOK_COMMENT" && fbPostsScope === "SPECIFIC" && selectedPostIds.length === 0) {
      setErrorMessage("Select at least one Facebook Post or Reel, or switch target scope to All Page Posts & Reels");
      return;
    }

    if (presetKey === "FACEBOOK_COMMENT" && !fbCommentPrivateEnabled && !fbCommentPublicEnabled) {
      setErrorMessage("Enable at least Messenger Private Reply or Public Facebook Comment Reply");
      return;
    }

    if (actionType === "MESSENGER_REPLY" && !template.trim()) {
      setErrorMessage("Messenger reply message cannot be empty");
      return;
    }

    if (presetKey === "FACEBOOK_COMMENT" && fbCommentPrivateEnabled && !template.trim()) {
      setErrorMessage("Default Messenger private reply message cannot be empty when enabled");
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const selectedFbPage = connectedPages.find((p) => p.id === selectedPageRecordId);
    const effectivePostIds =
      presetKey === "FACEBOOK_COMMENT" && fbPostsScope === "SPECIFIC" ? selectedPostIds : [];
    const activePostRules =
      presetKey === "FACEBOOK_COMMENT" && fbPostsScope === "SPECIFIC"
        ? effectivePostIds
            .map((id) => postRulesMap[id])
            .filter((r): r is PostRuleConfig => Boolean(r && r.enabled !== false))
        : [];
    const selectedMediaList = effectivePostIds.map(
      (id) => selectedMediaMap[id] || { id }
    );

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
        selectedMedia: selectedMediaList,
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
        postRules: activePostRules,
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
                    onChange={(e) => {
                      setSelectedPageRecordId(e.target.value);
                      setLoadedFbPosts([]);
                      setFbMediaNextCursor(null);
                      setFbMediaConnected(null);
                    }}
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
                <div className="space-y-4 pt-3 border-t border-[#1F1F1F]">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setFbPostsScope("ALL");
                        setActiveRuleTarget("DEFAULT");
                      }}
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        fbPostsScope === "ALL"
                          ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                          : "bg-[#0E0E0E] border-[#222222] text-[#A3A3A3] hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#F5F5F5]">
                        All current &amp; future Posts / Reels
                      </div>
                      <p className="text-[11px] text-[#737373] mt-1">
                        Triggers automatically on comments across every Facebook Page post, photo, video, and reel.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFbPostsScope("SPECIFIC")}
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        fbPostsScope === "SPECIFIC"
                          ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                          : "bg-[#0E0E0E] border-[#222222] text-[#A3A3A3] hover:border-[#333333]"
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#F5F5F5]">
                        Select Specific Posts &amp; Reels
                      </div>
                      <p className="text-[11px] text-[#737373] mt-1">
                        Load Facebook Page Reels &amp; Posts, pick specific items, and set separate keywords &amp; replies per item.
                      </p>
                    </button>
                  </div>

                  {fbPostsScope === "SPECIFIC" && (
                    <div className="space-y-3.5 pt-2 border-t border-[#1A1A1A]">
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
                              className="text-[11px] text-[#737373] hover:text-[#F87171] cursor-pointer"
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
                                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#111827] border border-[#1E3A8A]/60 text-xs"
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
                                    className="text-[#737373] hover:text-[#EF4444] cursor-pointer"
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

                      {/* Media Picker Filter & Search Controls */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0A0A0A] border border-[#222222] self-start">
                          {(
                            [
                              { key: "ALL", label: `All (${loadedFbPosts.length})` },
                              { key: "REELS", label: `Reels (${fbReelsCount})` },
                              { key: "POSTS", label: `Posts (${fbPostsCount})` },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.key}
                              type="button"
                              onClick={() => setFbMediaFilter(tab.key)}
                              className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors cursor-pointer ${
                                fbMediaFilter === tab.key
                                  ? "bg-[#1E3A8A] text-[#F5F5F5]"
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
                              value={fbMediaSearch}
                              onChange={(e) => setFbMediaSearch(e.target.value)}
                              placeholder="Search caption or ID..."
                              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#3B82F6]"
                            />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            isLoading={postsLoading}
                            onClick={() => handleLoadFbPosts()}
                            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                          >
                            {loadedFbPosts.length === 0 ? "Load Reels & Posts" : "Refresh"}
                          </Button>
                        </div>
                      </div>

                      {fbMediaPageName && (
                        <div className="text-[11px] font-mono text-[#737373]">
                          Loaded from Facebook Page{" "}
                          <span className="text-[#60A5FA]">{fbMediaPageName}</span>. Click cards to select or unselect.
                        </div>
                      )}

                      {postsError && (
                        <div className="p-3 rounded-lg bg-[#7F1D1D]/25 border border-[#991B1B] text-xs text-[#FCA5A5]">
                          {postsError}
                        </div>
                      )}

                      {filteredFbMedia.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto pr-1">
                          {filteredFbMedia.map((p) => {
                            const selected = selectedPostIds.includes(p.id);
                            const isReel = p.mediaProductType === "REELS" || p.mediaType === "REEL";
                            return (
                              <div
                                key={p.id}
                                onClick={() => togglePostSelection(p)}
                                className={`group rounded-xl overflow-hidden border cursor-pointer transition-all flex flex-col ${
                                  selected
                                    ? "bg-[#0F172A] border-[#3B82F6] ring-1 ring-[#3B82F6]/50"
                                    : "bg-[#111111] border-[#222222] hover:border-[#3A3A3A]"
                                }`}
                              >
                                <div className="relative aspect-[4/3] bg-[#0A0A0A] overflow-hidden">
                                  <FacebookMediaThumbnail
                                    src={p.pictureUrl}
                                    alt={p.message || p.id}
                                    mediaProductType={p.mediaProductType}
                                    mediaType={p.mediaType}
                                  />

                                  <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 border border-white/10 text-[10px] font-mono text-[#F5F5F5] flex items-center gap-1">
                                    {isReel ? (
                                      <Film className="w-2.5 h-2.5 text-[#60A5FA]" />
                                    ) : p.mediaType === "VIDEO" ? (
                                      <Video className="w-2.5 h-2.5 text-[#93C5FD]" />
                                    ) : (
                                      <ImageIcon className="w-2.5 h-2.5 text-[#A5B4FC]" />
                                    )}
                                    <span>{p.mediaType || (isReel ? "REEL" : "POST")}</span>
                                  </div>

                                  <div
                                    className={`absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center border transition-colors ${
                                      selected
                                        ? "bg-[#3B82F6] border-[#3B82F6] text-white"
                                        : "bg-black/60 border-white/30 text-transparent group-hover:border-white/70"
                                    }`}
                                  >
                                    <Check className="w-3 h-3 stroke-[3]" />
                                  </div>
                                </div>

                                <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                                  <p className="text-[11px] text-[#E5E5E5] line-clamp-2 leading-snug">
                                    {p.message || (
                                      <span className="italic text-[#737373]">
                                        {isReel ? "Facebook Reel (no caption)" : "Page Post (no caption)"}
                                      </span>
                                    )}
                                  </p>
                                  <div className="flex items-center justify-between text-[10px] font-mono text-[#737373]">
                                    <span>{p.commentsCount !== undefined ? `💬 ${p.commentsCount}` : isReel ? "Reel" : "Post"}</span>
                                    <div className="flex items-center gap-1.5">
                                      <span>…{p.id.slice(-6)}</span>
                                      {p.permalinkUrl && (
                                        <a
                                          href={p.permalinkUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          className="hover:text-[#F5F5F5]"
                                          title="Open on Facebook"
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

                      {fbMediaNextCursor && (
                        <div className="flex justify-center">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            isLoading={postsLoading}
                            onClick={() => handleLoadFbPosts(fbMediaNextCursor)}
                          >
                            Load More Posts &amp; Reels
                          </Button>
                        </div>
                      )}

                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={manualPostId}
                          onChange={(e) => setManualPostId(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddManualPostId();
                            }
                          }}
                          placeholder="Or paste Facebook Post / Reel ID manually (e.g. 871646052938222_123456)"
                          className="flex-1 px-3 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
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
                  {presetKey === "FACEBOOK_COMMENT"
                    ? "Comment Keywords & Per-Post / Reel Rules"
                    : "Keywords & Conversation Conditions"}
                </span>
              </div>
              {presetKey === "FACEBOOK_COMMENT" && (
                <span className="text-xs font-mono text-[#737373]">
                  {isEditingCustomPostRule
                    ? `Custom (${activeMediaLabel(activeRuleTarget)})`
                    : `Shared Default • ${curMatchType}`}
                </span>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {presetKey === "FACEBOOK_COMMENT" && fbPostsScope === "SPECIFIC" && selectedPostIds.length > 0 && (
                <div className="p-3.5 rounded-xl bg-[#0B0F1A] border border-[#1E293B] space-y-3">
                  <div>
                    <div className="text-xs font-semibold text-[#F5F5F5]">
                      Configure Separate Keywords &amp; Replies Per Post / Reel
                    </div>
                    <p className="text-[11px] text-[#737373] mt-0.5">
                      Pick any selected Facebook Post or Reel below to assign custom keywords, Messenger DM text, and public comment replies.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveRuleTarget("DEFAULT")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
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
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 cursor-pointer ${
                            isActiveTab
                              ? "bg-[#1E3A8A] text-[#EFF6FF] border-[#3B82F6]"
                              : "bg-[#141414] text-[#D4D4D4] border-[#2B2B2B] hover:border-[#404040]"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isCustom ? "bg-[#60A5FA]" : "bg-[#525252]"
                            }`}
                          />
                          <span>{activeMediaLabel(id)}</span>
                          {isCustom && <span className="text-[10px] font-mono opacity-80">(Custom)</span>}
                        </button>
                      );
                    })}
                  </div>

                  {activeRuleTarget !== "DEFAULT" && (
                    <div className="pt-2 border-t border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-xs text-[#F5F5F5] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isEditingCustomPostRule}
                          onChange={(e) =>
                            toggleCustomRuleForPost(activeRuleTarget, e.target.checked)
                          }
                          className="accent-[#3B82F6]"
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

              {presetKey === "FACEBOOK_COMMENT" &&
              fbPostsScope === "SPECIFIC" &&
              activeRuleTarget !== "DEFAULT" &&
              !isEditingCustomPostRule ? (
                <div className="p-4 rounded-xl bg-[#141414] border border-[#242424] text-xs text-[#A3A3A3] flex items-center justify-between gap-4">
                  <span>
                    This Facebook Post/Reel currently inherits the <strong>Shared Default Rule</strong>. Enable custom rules to set dedicated keywords &amp; replies.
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
                <>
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
                            value={curMatchType}
                            onChange={(e) => setCurMatchType(e.target.value as MatchType)}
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
                            checked={curCaseSensitive}
                            onChange={(e) => setCurCaseSensitive(e.target.checked)}
                          />
                          <span>Case Sensitive (Aa)</span>
                        </label>
                      </div>

                      {curMatchType !== "ANY_COMMENT" && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {FACEBOOK_KEYWORD_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  setCurKeywords(Array.from(new Set([...curKeywords, ...preset.keywords])))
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
                            {curKeywords.map((kw) => (
                              <span
                                key={kw}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#172554]/50 border border-[#1E3A8A] text-xs text-[#BFDBFE]"
                              >
                                {kw}
                                <button
                                  type="button"
                                  onClick={() => setCurKeywords(curKeywords.filter((k) => k !== kw))}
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
                      {curExcluded.map((kw) => (
                        <span
                          key={kw}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2D1414] border border-[#4B1E1E] text-[11px] text-[#FCA5A5]"
                        >
                          -{kw}
                          <button
                            type="button"
                            onClick={() =>
                              setCurExcluded(curExcluded.filter((k) => k !== kw))
                            }
                            className="cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </>
              )}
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
                      checked={curDmEnabled}
                      onChange={(e) => setCurDmEnabled(e.target.checked)}
                    />
                    <span>Send Messenger Private Reply (7-day Meta rule)</span>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#141414] border border-[#262626] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={curPublicEnabled}
                      onChange={(e) => setCurPublicEnabled(e.target.checked)}
                    />
                    <span>Post Public Comment Reply (POST /comment_id/comments)</span>
                  </label>
                </div>
              )}

              {(presetKey !== "FACEBOOK_COMMENT" || curDmEnabled) && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-[#D4D4D4]">
                      {presetKey === "HUMAN_HANDOVER"
                        ? "Optional Handoff Notice Sent Before Transfer"
                        : isEditingCustomPostRule
                        ? `Messenger Private Reply for ${activeMediaLabel(activeRuleTarget)}`
                        : "Messenger Response Message"}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCurDmTemplate(`${curDmTemplate} {{name}}`.trim())}
                        className="px-2 py-0.5 rounded bg-[#1A1A1A] border border-[#2B2B2B] text-[10px] font-mono text-[#60A5FA] cursor-pointer"
                      >
                        +&#123;&#123;name&#125;&#125;
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurDmTemplate(`${curDmTemplate} {{message}}`.trim())}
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
                          onClick={() => setCurDmTemplate(p.template)}
                          className="px-2 py-1 rounded bg-[#141414] border border-[#262626] hover:border-[#404040] text-[11px] text-[#A3A3A3] hover:text-[#F5F5F5] cursor-pointer"
                        >
                          Use {p.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={4}
                    value={curDmTemplate}
                    onChange={(e) => setCurDmTemplate(e.target.value)}
                    placeholder="Enter automated Messenger response..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
                  />
                  <div className="text-[11px] font-mono text-[#737373] text-right">
                    {curDmTemplate.length} / {presetKey === "FACEBOOK_COMMENT" ? 1000 : 2000} characters
                  </div>
                </div>
              )}

              {presetKey === "FACEBOOK_COMMENT" && curPublicEnabled && (
                <div className="space-y-2 pt-3 border-t border-[#1F1F1F]">
                  <label className="block text-xs font-medium text-[#D4D4D4]">
                    Public Comment Reply Variations (randomly rotated)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={pubReplyInput}
                      onChange={(e) => setPubReplyInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && pubReplyInput.trim()) {
                          e.preventDefault();
                          setCurPublicTemplates([...curPublicTemplates, pubReplyInput.trim()]);
                          setPubReplyInput("");
                        }
                      }}
                      placeholder="Add variation (e.g. Sent you a Messenger DM!)"
                      className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5]"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (pubReplyInput.trim()) {
                          setCurPublicTemplates([...curPublicTemplates, pubReplyInput.trim()]);
                          setPubReplyInput("");
                        }
                      }}
                    >
                      Add
                    </Button>
                  </div>
                  <div className="space-y-1.5">
                    {curPublicTemplates.map((r, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 rounded bg-[#141414] border border-[#222222] text-xs text-[#D4D4D4]"
                      >
                        <span className="truncate">{r}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setCurPublicTemplates(curPublicTemplates.filter((_, i) => i !== idx))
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
                      : `Hi! What is the ${curKeywords[0] || "price"}?`}
                  </div>
                </div>

                {/* Comment Public Reply Preview */}
                {presetKey === "FACEBOOK_COMMENT" && curPublicEnabled && (
                  <div className="ml-4 p-2 rounded-lg bg-[#111827] border border-[#1E3A8A]/50 text-[11px] text-[#93C5FD]">
                    <span className="font-semibold">Public Reply:</span>{" "}
                    {curPublicTemplates[0] || "Sent details via Messenger 📩"}
                  </div>
                )}

                {/* Automated Page Reply Bubble */}
                {(presetKey !== "FACEBOOK_COMMENT" || curDmEnabled) && curDmTemplate.trim() && (
                  <div className="flex justify-end">
                    <div className="max-w-[85%] px-3 py-2 rounded-2xl rounded-tr-xs bg-[#1877F2] text-xs text-white leading-relaxed">
                      {curDmTemplate
                        .replace(/{{\s*(username|name)\s*}}/gi, "Alex")
                        .replace(/{{\s*(comment|message)\s*}}/gi, curKeywords[0] || "price")}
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
