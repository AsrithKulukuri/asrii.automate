"use client";

import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardHeader, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import {
  ShieldCheck,
  Key,
  Trash2,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Lock,
  ShieldAlert,
  Star,
  UserCheck,
  RotateCcw,
} from "lucide-react";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import { usePlatform } from "@/components/providers/PlatformProvider";

interface FacebookPageRecord {
  id: string;
  pageId: string;
  pageName: string;
  pageCategory?: string | null;
  pictureUrl?: string | null;
  isActive: boolean;
  isDefault: boolean;
  healthStatus: string;
  isDeveloperToken: boolean;
  tokenExpiresAt?: string | null;
  tokenStatus?: "NEVER_EXPIRES" | "VALID" | "EXPIRING_SOON" | "EXPIRED";
  webhookSubscribed: boolean;
  subscribedFields: string[];
  scopes: string[];
  requiredScopes: string[];
  missingPermissions: string[];
  missingRecommendedCommentPermissions: string[];
  hasRequiredPermissions: boolean;
  hasCommentReplyPermission: boolean;
  createdAt: string;
}

interface PendingPageOption {
  id: string;
  name: string;
  category?: string;
  pictureUrl?: string;
}

interface PermissionCatalogItem {
  scope: string;
  required: boolean;
  appReviewRequired: boolean;
  accessLevelNote: string;
  purpose: string;
}

interface FacebookCapabilities {
  liveFacebookEnabled: boolean;
  oauthConfigured: boolean;
  apiVersion: string;
  webhookVerifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  redirectUri: string;
}

interface TrackedConversation {
  id: string;
  pageId: string;
  senderPsid: string;
  senderName?: string | null;
  messageCount: number;
  handedOverToHuman: boolean;
  handoverReason?: string | null;
  lastUserMessageAt?: string | null;
}

export function FacebookConnectPanel() {
  const searchParams = useSearchParams();
  const { refreshPlatformConnections } = usePlatform();

  const [pages, setPages] = useState<FacebookPageRecord[]>([]);
  const [pendingPages, setPendingPages] = useState<PendingPageOption[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalogItem[]>([]);
  const [capabilities, setCapabilities] = useState<FacebookCapabilities | null>(null);
  const [conversations, setConversations] = useState<TrackedConversation[]>([]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [tokenKind, setTokenKind] = useState<"PAGE" | "USER">("PAGE");
  const [tokenInput, setTokenInput] = useState("");
  const [pageIdInput, setPageIdInput] = useState("");
  const [pageNameInput, setPageNameInput] = useState("");

  const [isConnecting, setIsConnecting] = useState(false);
  const [refreshingPageId, setRefreshingPageId] = useState<string | null>(null);
  const [disconnectingPageId, setDisconnectingPageId] = useState<string | null>(null);
  const [selectingPageId, setSelectingPageId] = useState<string | null>(null);
  const [handoverUpdatingId, setHandoverUpdatingId] = useState<string | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(
    searchParams.get("platform")?.toLowerCase() === "facebook" ? searchParams.get("error") : null
  );
  const [successMessage, setSuccessMessage] = useState<string | null>(
    searchParams.get("platform")?.toLowerCase() === "facebook" &&
      searchParams.get("connected") === "oauth"
      ? "Facebook Page connected via Official Facebook OAuth and encrypted with AES-256-GCM!"
      : null
  );

  const reloadFacebookState = async () => {
    try {
      const [pagesRes, convRes] = await Promise.all([
        fetch("/api/meta/facebook/pages"),
        fetch("/api/meta/facebook/handover"),
      ]);
      if (pagesRes.ok) {
        const data = await pagesRes.json();
        setPages(Array.isArray(data.pages) ? data.pages : []);
        setPendingPages(Array.isArray(data.pendingPages) ? data.pendingPages : []);
        setCatalog(Array.isArray(data.permissionCatalog) ? data.permissionCatalog : []);
        setCapabilities(data.capabilities || null);
      }
      if (convRes.ok) {
        const convData = await convRes.json();
        setConversations(Array.isArray(convData.conversations) ? convData.conversations : []);
      }
      await refreshPlatformConnections();
    } catch {
      // Ignore transient load error
    }
  };

  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const [pagesRes, convRes] = await Promise.all([
          fetch("/api/meta/facebook/pages"),
          fetch("/api/meta/facebook/handover"),
        ]);
        if (!ignore && pagesRes.ok) {
          const data = await pagesRes.json();
          setPages(Array.isArray(data.pages) ? data.pages : []);
          setPendingPages(Array.isArray(data.pendingPages) ? data.pendingPages : []);
          setCatalog(Array.isArray(data.permissionCatalog) ? data.permissionCatalog : []);
          setCapabilities(data.capabilities || null);
        }
        if (!ignore && convRes.ok) {
          const convData = await convRes.json();
          setConversations(Array.isArray(convData.conversations) ? convData.conversations : []);
        }
      } catch {
        // Silent
      }
    }
    load();
    return () => {
      ignore = true;
    };
  }, []);

  const handleConnectToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;

    setIsConnecting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await fetch("/api/meta/facebook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: tokenInput.trim(),
          tokenKind,
          pageId: pageIdInput.trim() || undefined,
          pageName: pageNameInput.trim() || undefined,
          isDeveloperToken: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to connect Facebook Page");

      if (data.requiresPageSelection && Array.isArray(data.pages)) {
        setPendingPages(data.pages);
        setIsModalOpen(false);
        setSuccessMessage(
          `Found ${data.pages.length} Facebook Pages. Choose the Page you want to connect below.`
        );
        return;
      }

      const subNote = data.webhookSubscription?.subscribed
        ? " Page webhooks subscribed."
        : data.webhookSubscription?.details
        ? ` Note: ${data.webhookSubscription.details}`
        : "";

      setSuccessMessage(
        `Facebook Page "${data.page.pageName}" (${data.page.pageId}) verified and encrypted with AES-256-GCM.${subNote}`
      );
      setIsModalOpen(false);
      setTokenInput("");
      setPageIdInput("");
      setPageNameInput("");
      await reloadFacebookState();
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleSelectPendingPage = async (targetPageId: string) => {
    setSelectingPageId(targetPageId);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch("/api/meta/facebook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedPageId: targetPageId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to connect selected Page");
      setSuccessMessage(
        `Facebook Page "${data.page.pageName}" (${data.page.pageId}) connected and encrypted.`
      );
      setPendingPages([]);
      await reloadFacebookState();
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setSelectingPageId(null);
    }
  };

  const handleVerifyPage = async (pageRecordId: string) => {
    setRefreshingPageId(pageRecordId);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch("/api/meta/facebook/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facebookPageId: pageRecordId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      setSuccessMessage(
        `Page "${data.page.pageName}" verified cleanly. ${data.refreshNote || ""}`
      );
      await reloadFacebookState();
    } catch (err) {
      setErrorMessage((err as Error).message);
      await reloadFacebookState();
    } finally {
      setRefreshingPageId(null);
    }
  };

  const handleSetDefault = async (pageRecordId: string) => {
    setErrorMessage(null);
    try {
      const res = await fetch("/api/meta/facebook/pages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facebookPageId: pageRecordId }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to switch primary Page");
      }
      await reloadFacebookState();
    } catch (err) {
      setErrorMessage((err as Error).message);
    }
  };

  const handleDisconnectPage = async (page: FacebookPageRecord) => {
    if (
      !confirm(
        `Disconnect "${page.pageName}" (${page.pageId})? Stored Page tokens will be permanently deleted.`
      )
    ) {
      return;
    }

    setDisconnectingPageId(page.id);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch("/api/meta/facebook/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facebookPageId: page.id }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Disconnect failed");
      }
      setSuccessMessage(`Disconnected "${page.pageName}" and deleted stored encrypted token.`);
      await reloadFacebookState();
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setDisconnectingPageId(null);
    }
  };

  const handleResumeBotControl = async (conv: TrackedConversation) => {
    setHandoverUpdatingId(conv.id);
    try {
      const res = await fetch("/api/meta/facebook/handover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: conv.id,
          action: conv.handedOverToHuman ? "RESUME" : "PASS",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Handover update failed");
      await reloadFacebookState();
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setHandoverUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => setIsModalOpen(true)} leftIcon={<Key className="w-4 h-4" />}>
          {pages.length > 0 ? "Connect Another Facebook Page" : "Connect Page Access Token"}
        </Button>
        {capabilities?.oauthConfigured ? (
          <a href="/api/meta/facebook/oauth">
            <Button variant="secondary" leftIcon={<FacebookIcon className="w-4 h-4 text-[#60A5FA]" />}>
              Connect via Official Facebook OAuth
            </Button>
          </a>
        ) : (
          <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">
            <Button variant="secondary" leftIcon={<ExternalLink className="w-4 h-4" />}>
              Configure Facebook App OAuth
            </Button>
          </a>
        )}
      </div>

      {successMessage && (
        <div className="p-4 rounded-xl bg-[#064E3B]/30 border border-[#065F46] text-[#34D399] text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="p-4 rounded-xl bg-[#7F1D1D]/30 border border-[#991B1B] text-[#F87171] text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Multi-page Pending Selection Card */}
      {pendingPages.length > 0 && (
        <Card elevated className="border-[#1E3A8A]">
          <CardHeader>
            <div className="flex items-center gap-2">
              <FacebookIcon className="w-4 h-4 text-[#60A5FA]" />
              <span className="text-xs font-semibold uppercase tracking-wider font-mono text-[#F5F5F5]">
                Select Facebook Page to Connect
              </span>
            </div>
            <Badge variant="mock">{pendingPages.length} Pages Found</Badge>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {pendingPages.map((p) => (
              <div
                key={p.id}
                className="p-3 rounded-lg bg-[#141414] border border-[#262626] flex items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-semibold text-[#F5F5F5]">{p.name}</div>
                  <div className="text-[11px] font-mono text-[#737373]">
                    Page ID: {p.id} {p.category ? `• ${p.category}` : ""}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={selectingPageId === p.id}
                  onClick={() => handleSelectPendingPage(p.id)}
                >
                  Connect Page
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Connected Pages List */}
      {pages.length > 0 ? (
        <div className="space-y-6">
          {pages.map((page) => {
            const displayedScopes = Array.from(
              new Set([
                ...(page.scopes || []),
                ...(page.missingPermissions || []),
              ])
            );
            return (
              <Card key={page.id} elevated className="border-[#262626]">
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#0F172A] border border-[#1E3A8A] flex items-center justify-center text-[#60A5FA]">
                      <FacebookIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-[#F5F5F5]">{page.pageName}</h2>
                        <Badge
                          variant={
                            page.healthStatus === "HEALTHY"
                              ? "success"
                              : page.healthStatus === "WARNING"
                              ? "warning"
                              : "danger"
                          }
                        >
                          {page.healthStatus}
                        </Badge>
                        {page.isDefault && <Badge variant="live">PRIMARY PAGE</Badge>}
                        {page.isDeveloperToken && <Badge variant="mock">DEV PAGE TOKEN</Badge>}
                      </div>
                      <div className="text-xs text-[#737373] mt-0.5">
                        Facebook Page ID:{" "}
                        <span className="font-mono text-[#A3A3A3]">{page.pageId}</span>
                        {page.pageCategory ? ` • ${page.pageCategory}` : ""} • Graph API{" "}
                        {capabilities?.apiVersion || "v21.0"} • Token:{" "}
                        <span className="font-mono text-[#A3A3A3]">
                          {page.tokenStatus === "NEVER_EXPIRES"
                            ? "Long-Lived Page Token"
                            : page.tokenStatus || "VALID"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!page.isDefault && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleSetDefault(page.id)}
                        leftIcon={<Star className="w-3.5 h-3.5" />}
                      >
                        Set Primary
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      isLoading={refreshingPageId === page.id}
                      onClick={() => handleVerifyPage(page.id)}
                      leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                    >
                      Verify &amp; Refresh
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      isLoading={disconnectingPageId === page.id}
                      onClick={() => handleDisconnectPage(page)}
                      leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                    >
                      Disconnect
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  {page.missingPermissions.length > 0 && (
                    <div className="p-3.5 rounded-lg bg-[#3B1818]/40 border border-[#7F1D1D] text-xs text-[#FCA5A5] flex items-start gap-2">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#EF4444]" />
                      <div>
                        <div className="font-semibold text-[#F87171]">
                          Missing Required Facebook Page Permissions
                        </div>
                        <p className="mt-0.5">
                          Missing: {page.missingPermissions.join(", ")}. Re-authorize via Facebook OAuth or regenerate your Page Access Token.
                        </p>
                      </div>
                    </div>
                  )}

                  {!page.hasCommentReplyPermission && (
                    <div className="p-3 rounded-lg bg-[#78350F]/25 border border-[#92400E] text-[11px] text-[#FDE68A] flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#FBBF24]" />
                      <span>
                        Public Facebook comment replies (<code>POST /&#123;comment-id&#125;/comments</code>) require{" "}
                        <code>pages_manage_engagement</code> in Meta App Review for Live Mode external commenters.
                      </span>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-semibold text-[#A3A3A3] uppercase tracking-wider font-mono">
                        Verified Page Permissions &amp; Webhooks
                      </h3>
                      <Badge variant={page.webhookSubscribed ? "success" : "warning"} size="sm">
                        {page.webhookSubscribed
                          ? `Webhooks: ${page.subscribedFields.length || 0} fields`
                          : "Webhooks Not Subscribed"}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {displayedScopes.map((scopeName) => {
                        const isMissing = page.missingPermissions.includes(scopeName);
                        const meta = catalog.find((c) => c.scope === scopeName);
                        return (
                          <div
                            key={scopeName}
                            className={`p-3 rounded-lg border flex items-start gap-2.5 ${
                              isMissing
                                ? "bg-[#241414] border-[#4B1E1E]"
                                : "bg-[#141414] border-[#222222]"
                            }`}
                          >
                            {isMissing ? (
                              <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                            )}
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-mono font-medium text-[#F5F5F5]">
                                  {scopeName}
                                </span>
                                <Badge variant={isMissing ? "danger" : "success"} size="sm">
                                  {isMissing ? "Missing" : "Verified"}
                                </Badge>
                              </div>
                              <div className="text-[11px] text-[#737373] mt-0.5">
                                {meta?.purpose || "Granted Facebook Page API permission"}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#0E0E0E] border border-[#1F1F1F] flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 text-[#A3A3A3]">
                      <Lock className="w-4 h-4 text-[#34D399]" />
                      <span>
                        Page Access Token encrypted at rest with AES-256-GCM. Never exposed to browser JavaScript.
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card className="flex flex-col justify-between">
            <CardContent className="p-6 space-y-4">
              <div className="w-10 h-10 rounded-xl bg-[#0F172A] border border-[#1E3A8A] flex items-center justify-center text-[#60A5FA]">
                <FacebookIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#F5F5F5]">
                  Option A: Official Facebook OAuth
                </h3>
                <p className="text-xs text-[#A3A3A3] mt-1.5 leading-relaxed">
                  Authorize Facebook Login, select your Facebook Page (e.g.{" "}
                  <strong>roadfacing.com</strong>, Page ID <code>871646052938222</code>), acquire a Page Access Token, and subscribe webhooks automatically.
                </p>
              </div>
              <ul className="text-xs text-[#737373] space-y-1.5 list-disc list-inside">
                <li>Requests pages_show_list, pages_messaging, pages_manage_metadata, pages_read_engagement</li>
                <li>Supports single &amp; multi-Page selection</li>
                <li>Exchanges short-lived token for long-lived access</li>
              </ul>
            </CardContent>
            <div className="p-6 pt-0">
              {capabilities?.oauthConfigured ? (
                <a href="/api/meta/facebook/oauth" className="w-full block">
                  <Button
                    variant="primary"
                    className="w-full"
                    leftIcon={<FacebookIcon className="w-4 h-4" />}
                  >
                    Connect with Facebook OAuth
                  </Button>
                </a>
              ) : (
                <a
                  href="https://developers.facebook.com/apps/"
                  target="_blank"
                  rel="noreferrer"
                  className="w-full block"
                >
                  <Button variant="secondary" className="w-full" leftIcon={<ExternalLink className="w-4 h-4" />}>
                    Open Meta App Dashboard
                  </Button>
                </a>
              )}
            </div>
          </Card>

          <Card className="flex flex-col justify-between border-[#2B2B2B]">
            <CardContent className="p-6 space-y-4">
              <div className="w-10 h-10 rounded-xl bg-[#1A1A1A] border border-[#2E2E2E] flex items-center justify-center text-[#F5F5F5]">
                <Key className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-[#F5F5F5]">
                    Option B: Page / Developer Token Connect
                  </h3>
                  <Badge variant="mock">GRAPH EXPLORER READY</Badge>
                </div>
                <p className="text-xs text-[#A3A3A3] mt-1.5 leading-relaxed">
                  Paste your Facebook Page Access Token (<code>EAA...</code>) for{" "}
                  <strong>roadfacing.com</strong> (<code>871646052938222</code>). We verify Page ownership &amp; permissions before encrypting.
                </p>
              </div>
              <ul className="text-xs text-[#737373] space-y-1.5 list-disc list-inside">
                <li>Distinguishes Facebook Page ID from App ID &amp; IG Account ID</li>
                <li>Server-side AES-256-GCM encryption on submission</li>
                <li>Auto-subscribes Page webhook fields when permitted</li>
              </ul>
            </CardContent>
            <div className="p-6 pt-0">
              <Button
                variant="primary"
                className="w-full"
                onClick={() => setIsModalOpen(true)}
                leftIcon={<Key className="w-4 h-4" />}
              >
                Connect Facebook Page Token
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Active Human Handover / Conversations Panel */}
      {conversations.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#60A5FA]" />
              <span className="text-xs font-semibold text-[#F5F5F5] uppercase tracking-wider font-mono">
                Messenger Conversations &amp; Human Handover State
              </span>
            </div>
            <Badge variant="neutral">{conversations.length} tracked</Badge>
          </CardHeader>
          <CardContent className="space-y-2">
            {conversations.map((conv) => (
              <div
                key={conv.id}
                className="p-3 rounded-lg bg-[#141414] border border-[#222222] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[#F5F5F5]">PSID {conv.senderPsid}</span>
                    <Badge variant={conv.handedOverToHuman ? "warning" : "success"} size="sm">
                      {conv.handedOverToHuman ? "Human Agent Control" : "Bot Active"}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-[#737373] mt-0.5">
                    Page {conv.pageId} • {conv.messageCount} messages
                    {conv.handoverReason ? ` • ${conv.handoverReason}` : ""}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant={conv.handedOverToHuman ? "primary" : "outline"}
                  isLoading={handoverUpdatingId === conv.id}
                  onClick={() => handleResumeBotControl(conv)}
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                >
                  {conv.handedOverToHuman ? "Resume Bot Control" : "Hand Over to Human"}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Facebook Page Token Connect Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Connect Facebook Page Token"
        description="Submit a Facebook Page Access Token or User Token granting access to roadfacing.com (871646052938222)."
      >
        <form onSubmit={handleConnectToken} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
              Token Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTokenKind("PAGE")}
                className={`p-2 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                  tokenKind === "PAGE"
                    ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                    : "bg-[#0A0A0A] border-[#2B2B2B] text-[#A3A3A3]"
                }`}
              >
                <div className="font-semibold">Page Access Token</div>
                <div className="text-[10px] text-[#737373]">Direct GET /me?fields=id,name</div>
              </button>
              <button
                type="button"
                onClick={() => setTokenKind("USER")}
                className={`p-2 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                  tokenKind === "USER"
                    ? "bg-[#0F172A] border-[#3B82F6] text-[#F5F5F5]"
                    : "bg-[#0A0A0A] border-[#2B2B2B] text-[#A3A3A3]"
                }`}
              >
                <div className="font-semibold">User Access Token</div>
                <div className="text-[10px] text-[#737373]">Discover Pages via /me/accounts</div>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
              {tokenKind === "PAGE" ? "Facebook Page Access Token *" : "Facebook User Access Token *"}
            </label>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={
                tokenKind === "PAGE"
                  ? "Paste Page Access Token (EAA...) for 871646052938222"
                  : "Paste User Access Token (EAA...) with pages_show_list"
              }
              required
              className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                Facebook Page ID (Recommended)
              </label>
              <input
                type="text"
                value={pageIdInput}
                onChange={(e) => setPageIdInput(e.target.value)}
                placeholder="871646052938222"
                className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                Page Name Hint (Optional)
              </label>
              <input
                type="text"
                value={pageNameInput}
                onChange={(e) => setPageNameInput(e.target.value)}
                placeholder="roadfacing.com"
                className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#141414] border border-[#222222] text-[11px] text-[#A3A3A3] space-y-1">
            <div className="flex items-center gap-1.5 text-[#F5F5F5] font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Page ID Primary Validation &amp; Security</span>
            </div>
            <p>
              Validation uses your Facebook Page ID (e.g. <code>871646052938222</code>) as the primary identity — NOT your Meta App ID, Facebook User ID, or Instagram Account ID (<code>1784...</code>). Meta&apos;s canonical Page name is stored automatically, and tokens are AES-256-GCM encrypted server-side.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isConnecting}>
              Verify, Encrypt &amp; Connect Page
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
