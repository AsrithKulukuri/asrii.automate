"use client";

import React, { useState, useEffect, Suspense } from "react";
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
} from "lucide-react";
import { InstagramIcon } from "@/components/icons/InstagramIcon";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import { FacebookConnectPanel } from "@/components/connect/FacebookConnectPanel";
import { usePlatform } from "@/components/providers/PlatformProvider";

interface AccountData {
  id: string;
  igUserId: string;
  igUsername: string;
  igName?: string;
  profilePictureUrl?: string;
  healthStatus: string;
  isDeveloperToken: boolean;
  tokenExpiresAt?: string | null;
  tokenStatus?: "VALID" | "EXPIRING_SOON" | "EXPIRED";
  scopes: string[];
  requiredScopes?: string[];
  missingPermissions?: string[];
  hasRequiredPermissions?: boolean;
  provider?: "instagram" | "facebook";
  createdAt: string;
}

interface CapabilitiesData {
  liveMetaEnabled: boolean;
  oauthConfigured: boolean;
  loginProvider: "instagram" | "facebook";
  apiVersion: string;
  webhookVerifyTokenConfigured: boolean;
}

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  instagram_business_basic: "Read Instagram Professional profile information and ID (Instagram Login)",
  instagram_business_manage_comments: "Read comments, post public acknowledgements, and receive comment webhooks",
  instagram_business_manage_messages: "Send permitted private replies and DMs within Meta windows",
  instagram_basic: "Read basic Instagram profile information and ID",
  instagram_manage_comments: "Read comments and subscribe to comment webhook events",
  instagram_manage_messages: "Send permitted private replies to comments within 7 days",
  pages_show_list: "Show connected Facebook Pages linked to Instagram",
  pages_read_engagement: "Read engagement and Page-linked Instagram metadata",
};

function ConnectContent() {
  const searchParams = useSearchParams();
  const { platform, setPlatform, refreshPlatformConnections } = usePlatform();
  const urlPlatform = searchParams.get("platform")?.toUpperCase();
  const activeTab: "INSTAGRAM" | "FACEBOOK" =
    urlPlatform === "FACEBOOK" || urlPlatform === "INSTAGRAM" ? urlPlatform : platform;

  const [account, setAccount] = useState<AccountData | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilitiesData | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [devToken, setDevToken] = useState("");
  const [devIgUsername, setDevIgUsername] = useState("");
  const [devIgUserId, setDevIgUserId] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    activeTab === "INSTAGRAM" ? searchParams.get("error") : null
  );
  const [successMessage, setSuccessMessage] = useState<string | null>(
    activeTab === "INSTAGRAM" && searchParams.get("connected") === "oauth"
      ? "Instagram account connected via Official Meta OAuth and token encrypted with AES-256-GCM!"
      : null
  );

  const reloadAccount = async () => {
    try {
      const res = await fetch("/api/meta/account");
      const data = await res.json();
      if (data.capabilities) {
        setCapabilities(data.capabilities);
      }
      if (data.connected && data.account) {
        setAccount(data.account);
      } else {
        setAccount(null);
      }
      await refreshPlatformConnections();
    } catch {
      setAccount(null);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function loadAccount() {
      try {
        const res = await fetch("/api/meta/account");
        const data = await res.json();
        if (!ignore) {
          if (data.capabilities) {
            setCapabilities(data.capabilities);
          }
          if (data.connected && data.account) {
            setAccount(data.account);
          } else {
            setAccount(null);
          }
        }
      } catch {
        if (!ignore) {
          setAccount(null);
        }
      }
    }
    loadAccount();
    return () => {
      ignore = true;
    };
  }, []);

  const handleConnectDeveloperToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devToken.trim()) return;

    setIsConnecting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await fetch("/api/meta/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: devToken.trim(),
          igUsername: devIgUsername.trim(),
          igUserId: devIgUserId.trim(),
          isDeveloperToken: true,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to connect token");
      }

      const subNote = data.webhookSubscription?.subscribed
        ? " Webhook subscription (comments, messages) activated."
        : data.webhookSubscription?.details
        ? ` Note: ${data.webhookSubscription.details}`
        : "";

      setSuccessMessage(
        `Instagram account @${data.account.igUsername} verified and encrypted with AES-256-GCM.${subNote}`
      );
      setIsModalOpen(false);
      setDevToken("");
      setDevIgUsername("");
      setDevIgUserId("");
      reloadAccount();
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleVerifyAndRefresh = async () => {
    if (!account) return;
    setIsRefreshing(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const res = await fetch("/api/meta/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: account.id, refreshToken: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Verification failed");
      }
      if (data.account) {
        setAccount(data.account);
      }
      const notes = [
        "Permissions verified with Meta.",
        data.tokenRefreshed ? "Long-lived token refreshed." : data.refreshNote,
        data.webhookSubscription?.subscribed
          ? "Webhook subscription active."
          : data.webhookSubscription?.details,
      ]
        .filter(Boolean)
        .join(" ");
      setSuccessMessage(notes);
    } catch (err) {
      setErrorMessage((err as Error).message);
      reloadAccount();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("Are you sure you want to disconnect this Instagram account? Stored tokens will be permanently deleted.")) {
      return;
    }

    setIsDisconnecting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await fetch("/api/meta/disconnect", { method: "POST" });
      setAccount(null);
      setSuccessMessage("Account disconnected and stored token permanently deleted.");
    } catch (err) {
      setErrorMessage((err as Error).message);
    } finally {
      setIsDisconnecting(false);
    }
  };

  const allDisplayedScopes = account
    ? Array.from(
        new Set([
          ...(account.scopes || []),
          ...(account.missingPermissions || []),
        ])
      )
    : [];

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">
            {activeTab === "FACEBOOK"
              ? "Integrations — Facebook Pages"
              : "Integrations — Instagram Accounts"}
          </h1>
          <p className="text-sm text-[#A3A3A3] mt-1">
            {activeTab === "FACEBOOK"
              ? "Connect and manage Facebook Pages (e.g. roadfacing.com) for Messenger & Page comment automation."
              : `Connect your Instagram Professional (Business or Creator) account via official Meta Graph API ${
                  capabilities?.apiVersion || "v21.0"
                }.`}
          </p>
        </div>

        {/* Integrations Platform Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#111111] border border-[#222222] self-start">
          <button
            type="button"
            onClick={() => setPlatform("INSTAGRAM")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "INSTAGRAM"
                ? "bg-[#222222] text-[#F5F5F5]"
                : "text-[#737373] hover:text-[#D4D4D4]"
            }`}
          >
            <InstagramIcon className="w-3.5 h-3.5 text-[#F472B6]" />
            <span>Instagram</span>
          </button>
          <button
            type="button"
            onClick={() => setPlatform("FACEBOOK")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === "FACEBOOK"
                ? "bg-[#222222] text-[#F5F5F5]"
                : "text-[#737373] hover:text-[#D4D4D4]"
            }`}
          >
            <FacebookIcon className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span>Facebook Pages</span>
          </button>
        </div>
      </div>

      {activeTab === "FACEBOOK" ? (
        <FacebookConnectPanel />
      ) : (
        <>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => setIsModalOpen(true)} leftIcon={<Key className="w-4 h-4" />}>
          {account ? "Update / Connect Another Account" : "Connect Instagram Test Account"}
        </Button>
        {capabilities?.oauthConfigured && (
          <a href="/api/meta/oauth">
            <Button variant="secondary" leftIcon={<InstagramIcon className="w-4 h-4" />}>
              Connect via Official Meta OAuth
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

      {/* Account Status Card */}
      {account ? (
        <Card elevated className="border-[#262626]">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#1A1A1A] border border-[#2E2E2E] flex items-center justify-center text-[#F5F5F5]">
                <InstagramIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-[#F5F5F5]">
                    @{account.igUsername}
                  </h2>
                  <Badge
                    variant={
                      account.healthStatus === "HEALTHY"
                        ? "success"
                        : account.healthStatus === "WARNING"
                        ? "warning"
                        : "danger"
                    }
                  >
                    {account.healthStatus}
                  </Badge>
                  {account.isDeveloperToken && (
                    <Badge variant="mock">DEVELOPMENT TOKEN</Badge>
                  )}
                  {account.provider && (
                    <Badge variant="neutral">
                      {account.provider === "facebook" ? "Facebook Graph" : "Instagram Login"}
                    </Badge>
                  )}
                </div>
                <div className="text-xs text-[#737373] mt-0.5">
                  IG Professional ID:{" "}
                  <span className="font-mono text-[#A3A3A3]">{account.igUserId}</span>{" "}
                  • Graph API {capabilities?.apiVersion || "v21.0"}
                  {account.tokenExpiresAt && (
                    <>
                      {" "}
                      • Expires:{" "}
                      <span className="font-mono text-[#A3A3A3]">
                        {new Date(account.tokenExpiresAt).toLocaleDateString()}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                isLoading={isRefreshing}
                onClick={handleVerifyAndRefresh}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Verify &amp; Refresh
              </Button>
              <Button
                variant="danger"
                size="sm"
                isLoading={isDisconnecting}
                onClick={handleDisconnect}
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
              >
                Disconnect
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            {account.missingPermissions && account.missingPermissions.length > 0 && (
              <div className="p-3.5 rounded-lg bg-[#3B1818]/40 border border-[#7F1D1D] text-xs text-[#FCA5A5] flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#EF4444]" />
                <div>
                  <div className="font-semibold text-[#F87171]">
                    Missing Required Permissions
                  </div>
                  <p className="mt-0.5">
                    This connected account is missing: {account.missingPermissions.join(", ")}. Regenerate your token with these permissions enabled before dispatching live messages.
                  </p>
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-semibold text-[#A3A3A3] uppercase tracking-wider font-mono mb-3">
                Verified Meta Permissions (Scopes)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {allDisplayedScopes.map((scopeName) => {
                  const isMissing = account.missingPermissions?.includes(scopeName);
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
                          {SCOPE_DESCRIPTIONS[scopeName] || "Granted Meta API scope"}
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
                <span>Encrypted at rest using AES-256-GCM. Tokens are never exposed to browser bundles.</span>
              </div>
              <span className="text-[11px] font-mono text-[#737373]">
                IV: 16 bytes • Tag: 16 bytes
              </span>
            </div>
          </CardContent>
        </Card>
      ) : (
        /* Unconnected State: Connection Options */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Option A: Meta OAuth */}
          <Card className="flex flex-col justify-between">
            <CardContent className="p-6 space-y-4">
              <div className="w-10 h-10 rounded-xl bg-[#1A1A1A] border border-[#2E2E2E] flex items-center justify-center text-[#F5F5F5]">
                <InstagramIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#F5F5F5]">
                  Option A: Official Meta OAuth
                </h3>
                <p className="text-xs text-[#A3A3A3] mt-1.5 leading-relaxed">
                  Authorize your Instagram Professional account directly via Meta OAuth and exchange for a 60-day long-lived token.
                </p>
              </div>
              <ul className="text-xs text-[#737373] space-y-1.5 list-disc list-inside">
                <li>Requires Instagram Business or Creator account</li>
                <li>Uses {capabilities?.loginProvider === "facebook" ? "Facebook Login" : "Instagram Login"} OAuth flow</li>
                <li>Automatically subscribes comment &amp; message webhooks</li>
              </ul>
            </CardContent>
            <div className="p-6 pt-0 space-y-2">
              {capabilities?.oauthConfigured ? (
                <a href="/api/meta/oauth" className="w-full block">
                  <Button variant="primary" className="w-full" leftIcon={<InstagramIcon className="w-4 h-4" />}>
                    Connect with Meta OAuth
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
                    Open Meta App Setup
                  </Button>
                </a>
              )}
            </div>
          </Card>

          {/* Option B: Developer Token Connect */}
          <Card className="flex flex-col justify-between border-[#2B2B2B]">
            <CardContent className="p-6 space-y-4">
              <div className="w-10 h-10 rounded-xl bg-[#1A1A1A] border border-[#2E2E2E] flex items-center justify-center text-[#F5F5F5]">
                <Key className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-[#F5F5F5]">
                    Option B: Developer Token Connect
                  </h3>
                  <Badge variant="mock">RECOMMENDED FOR TESTING</Badge>
                </div>
                <p className="text-xs text-[#A3A3A3] mt-1.5 leading-relaxed">
                  Connect using a generated Instagram API Setup token (<code>IGAA...</code>) or Facebook Page token (<code>EAA...</code>) with live permission verification.
                </p>
              </div>
              <ul className="text-xs text-[#737373] space-y-1.5 list-disc list-inside">
                <li>Validates account ownership &amp; required permissions</li>
                <li>AES-256-GCM token encryption on submission</li>
                <li>Never stored in localStorage or exposed to client</li>
              </ul>
            </CardContent>
            <div className="p-6 pt-0">
              <Button
                variant="primary"
                className="w-full"
                onClick={() => setIsModalOpen(true)}
                leftIcon={<Key className="w-4 h-4" />}
              >
                Connect Developer Token
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Developer Token Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Connect Developer Token"
        description="Submit your Instagram API setup token for authorized testing. Permissions and account ownership are verified with Meta before AES-256-GCM encryption."
      >
        <form onSubmit={handleConnectDeveloperToken} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
              Instagram Login or Page Access Token
            </label>
            <input
              type="password"
              value={devToken}
              onChange={(e) => setDevToken(e.target.value)}
              placeholder="Paste the token generated by Meta (IGAA... or EAA...)"
              required
              className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
            />
            <p className="text-[11px] text-[#737373] mt-1">
              Requires <code className="font-mono">instagram_business_basic</code>,{" "}
              <code className="font-mono">instagram_business_manage_comments</code>, and{" "}
              <code className="font-mono">instagram_business_manage_messages</code> (or legacy Facebook equivalents).
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                Instagram Handle (Optional Check)
              </label>
              <input
                type="text"
                value={devIgUsername}
                onChange={(e) => setDevIgUsername(e.target.value)}
                placeholder="your.instagram.handle"
                className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#D4D4D4] mb-1.5">
                IG Professional ID (Optional Check)
              </label>
              <input
                type="text"
                value={devIgUserId}
                onChange={(e) => setDevIgUserId(e.target.value)}
                placeholder="178414..."
                className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#141414] border border-[#222222] text-[11px] text-[#A3A3A3] space-y-1">
            <div className="flex items-center gap-1.5 text-[#F5F5F5] font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Security Guarantee</span>
            </div>
            <p>
              Your token will be encrypted server-side using AES-256-GCM. Raw tokens are never logged or returned in responses.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={isConnecting}
            >
              Verify, Encrypt &amp; Save
            </Button>
          </div>
        </form>
      </Modal>
        </>
      )}
    </div>
  );
}

export default function ConnectPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-[#737373]">Loading connection status...</div>}>
      <ConnectContent />
    </Suspense>
  );
}
