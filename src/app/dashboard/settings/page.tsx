"use client";

import React, { useEffect, useState } from "react";
import { Card, CardHeader, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Webhook,
  ShieldCheck,
  Copy,
  Check,
  Zap,
  Users,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { usePlatform } from "@/components/providers/PlatformProvider";
import { InstagramIcon } from "@/components/icons/InstagramIcon";
import { FacebookIcon } from "@/components/icons/FacebookIcon";

interface WebhookStatusData {
  platform?: "INSTAGRAM" | "FACEBOOK";
  callbackUrl: string;
  verifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  liveMetaEnabled: boolean;
  loginProvider: string;
  apiVersion: string;
  realWebhookEventsCount: number;
  lastWebhookReceivedAt: string | null;
  connectedAccountCount: number;
  subscriptionStatus: "ACTIVE_RECEIVING" | "CONFIGURED_AWAITING_EVENTS" | "INCOMPLETE_CONFIG";
}

interface WebhookPingResult {
  success: boolean;
  status: string;
  verifiedAt: string;
  httpStatus?: number;
  exactChallengeMatch?: boolean;
  testedOrigin?: string;
  error?: string;
}

export default function SettingsPage() {
  const { platform } = usePlatform();
  const isFacebook = platform === "FACEBOOK";

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [webhookStatus, setWebhookStatus] = useState<WebhookStatusData | null>(null);
  const [testVerifyTokenInput, setTestVerifyTokenInput] = useState("");
  const [isTestingWebhook, setIsTestingWebhook] = useState(false);
  const [webhookTestResult, setWebhookTestResult] = useState<WebhookPingResult | null>(null);

  const defaultPath = isFacebook ? "/api/webhooks/facebook" : "/api/webhooks/instagram";
  const callbackUrl =
    webhookStatus?.callbackUrl ||
    (typeof window !== "undefined"
      ? `${window.location.origin}${defaultPath}`
      : `http://localhost:3000${defaultPath}`);

  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const res = await fetch(
          `/api/settings/test-webhook?platform=${isFacebook ? "facebook" : "instagram"}`
        );
        if (res.ok) {
          const data = await res.json();
          if (!ignore) {
            setWebhookStatus(data);
            setWebhookTestResult(null);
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
  }, [isFacebook]);

  const copyToClipboard = (text: string, field: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const testWebhookHandshake = async () => {
    setIsTestingWebhook(true);
    setWebhookTestResult(null);
    try {
      const res = await fetch("/api/settings/test-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform: isFacebook ? "FACEBOOK" : "INSTAGRAM",
          ...(testVerifyTokenInput.trim()
            ? { verifyToken: testVerifyTokenInput.trim() }
            : {}),
        }),
      });
      const data = await res.json();
      setWebhookTestResult(data);
    } catch (e) {
      setWebhookTestResult({
        success: false,
        status: "VERIFICATION_FAILED",
        verifiedAt: new Date().toISOString(),
        error: e instanceof Error ? e.message : "Failed to run endpoint test",
      });
    } finally {
      setIsTestingWebhook(false);
    }
  };

  const statusBadgeVariant =
    webhookStatus?.subscriptionStatus === "ACTIVE_RECEIVING"
      ? "success"
      : webhookStatus?.subscriptionStatus === "CONFIGURED_AWAITING_EVENTS"
      ? "warning"
      : "danger";

  const statusBadgeLabel =
    webhookStatus?.subscriptionStatus === "ACTIVE_RECEIVING"
      ? `Receiving Events (${webhookStatus.realWebhookEventsCount})`
      : webhookStatus?.subscriptionStatus === "CONFIGURED_AWAITING_EVENTS"
      ? "Endpoint Ready • Awaiting Meta Events"
      : "Environment Config Incomplete";

  const verifyEnvVar = isFacebook ? "FACEBOOK_VERIFY_TOKEN" : "META_VERIFY_TOKEN";
  const secretEnvVar = isFacebook ? "FACEBOOK_APP_SECRET / META_APP_SECRET" : "META_APP_SECRET";
  const liveEnvVar = isFacebook ? "ENABLE_LIVE_FACEBOOK" : "ENABLE_LIVE_META";

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <div className="flex items-center gap-2.5">
          {isFacebook ? (
            <FacebookIcon className="w-5 h-5 text-[#60A5FA]" />
          ) : (
            <InstagramIcon className="w-5 h-5 text-[#F472B6]" />
          )}
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F5F5]">
            {isFacebook ? "Facebook Page & Webhook Settings" : "Instagram Account & Webhook Settings"}
          </h1>
        </div>
        <p className="text-sm text-[#A3A3A3] mt-1">
          {isFacebook
            ? "Configure isolated Facebook Page / Messenger webhook verification (/api/webhooks/facebook) and review security status."
            : "Configure official Meta Instagram webhook endpoints, verify deployed endpoint handshakes, and review security settings."}
        </p>
      </div>

      {/* Webhook Configuration */}
      <Card elevated className="border-[#262626]">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-[#A3A3A3]" />
            <span className="text-xs font-semibold text-[#F5F5F5] uppercase tracking-wider font-mono">
              {isFacebook
                ? "Facebook Messenger & Page Webhook Verification"
                : "Instagram Webhook Verification Configuration"}
            </span>
          </div>
          <Badge variant={statusBadgeVariant}>{statusBadgeLabel}</Badge>
        </CardHeader>
        <CardContent className="space-y-5">
          <p className="text-xs text-[#A3A3A3] leading-relaxed">
            Configure this Callback URL in Meta Developer Portal under{" "}
            <strong>{isFacebook ? "Messenger > Settings (Webhooks) / Page Webhooks" : "Instagram > Webhooks"}</strong>{" "}
            and enter the exact Verify Token configured in your server&apos;s{" "}
            <code className="font-mono text-[#F5F5F5]">{verifyEnvVar}</code> environment variable.
            Secrets remain strictly server-side.
          </p>

          {/* Readiness Grid */}
          {webhookStatus && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[#141414] border border-[#222222] flex items-center gap-2">
                {webhookStatus.verifyTokenConfigured ? (
                  <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#EF4444] shrink-0" />
                )}
                <div>
                  <div className="font-mono text-[11px] text-[#F5F5F5]">{verifyEnvVar}</div>
                  <div className="text-[11px] text-[#737373]">
                    {webhookStatus.verifyTokenConfigured ? "Configured on server" : "Missing on server"}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#141414] border border-[#222222] flex items-center gap-2">
                {webhookStatus.appSecretConfigured ? (
                  <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0" />
                )}
                <div>
                  <div className="font-mono text-[11px] text-[#F5F5F5]">{secretEnvVar}</div>
                  <div className="text-[11px] text-[#737373]">
                    {webhookStatus.appSecretConfigured ? "HMAC Verification Active" : "Missing on server"}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#141414] border border-[#222222] flex items-center gap-2">
                {webhookStatus.liveMetaEnabled ? (
                  <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0" />
                )}
                <div>
                  <div className="font-mono text-[11px] text-[#F5F5F5]">{liveEnvVar}</div>
                  <div className="text-[11px] text-[#737373]">
                    {webhookStatus.liveMetaEnabled
                      ? `Live (${webhookStatus.loginProvider} • ${webhookStatus.apiVersion})`
                      : "Mock Only (false)"}
                  </div>
                </div>
              </div>
            </div>
          )}

          {isFacebook && (
            <div className="p-3.5 rounded-lg bg-[#0F172A]/40 border border-[#1E3A8A]/60 text-[11px] text-[#BFDBFE] space-y-1.5">
              <div className="font-semibold text-[#93C5FD]">
                Required Meta Webhook Subscriptions for Facebook Page (roadfacing.com):
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono">
                {[
                  "messages",
                  "messaging_postbacks",
                  "message_deliveries",
                  "message_reads",
                  "message_reactions",
                  "messaging_handovers",
                  "feed",
                ].map((field) => (
                  <span
                    key={field}
                    className="px-2 py-0.5 rounded bg-[#172554]/80 border border-[#1E3A8A] text-[#DBEAFE]"
                  >
                    {field}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                Callback URL
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={callbackUrl}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5]"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => copyToClipboard(callbackUrl, "url")}
                  leftIcon={
                    copiedField === "url" ? (
                      <Check className="w-3.5 h-3.5 text-[#34D399]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )
                  }
                >
                  {copiedField === "url" ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D4D4D4] mb-1">
                Test Verify Token (Optional — leave blank to test server&apos;s {verifyEnvVar})
              </label>
              <input
                type="password"
                value={testVerifyTokenInput}
                onChange={(e) => setTestVerifyTokenInput(e.target.value)}
                placeholder={`Paste hub.verify_token from Meta Portal to verify against ${verifyEnvVar}...`}
                className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#2B2B2B] text-xs font-mono text-[#F5F5F5] focus:outline-none focus:border-[#F5F5F5]"
              />
            </div>
          </div>

          <div className="pt-2 flex flex-col gap-3 border-t border-[#1F1F1F]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <Button
                size="sm"
                variant="outline"
                isLoading={isTestingWebhook}
                onClick={testWebhookHandshake}
                leftIcon={<Zap className="w-3.5 h-3.5" />}
              >
                Test Live {isFacebook ? "Facebook" : "Instagram"} Endpoint Handshake (HTTP GET)
              </Button>

              {webhookStatus?.lastWebhookReceivedAt && (
                <span className="text-[11px] font-mono text-[#737373]">
                  Last signed webhook: {new Date(webhookStatus.lastWebhookReceivedAt).toLocaleString()}
                </span>
              )}
            </div>

            {webhookTestResult && (
              <div
                className={`p-3 rounded-lg border text-xs font-mono flex items-start gap-2 ${
                  webhookTestResult.success
                    ? "bg-[#064E3B]/25 border-[#065F46] text-[#34D399]"
                    : "bg-[#7F1D1D]/25 border-[#991B1B] text-[#F87171]"
                }`}
              >
                {webhookTestResult.success ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <div>
                    {webhookTestResult.status} (HTTP {webhookTestResult.httpStatus || "ERR"}) —{" "}
                    {new Date(webhookTestResult.verifiedAt).toLocaleTimeString()}
                  </div>
                  {webhookTestResult.success ? (
                    <div className="text-[11px] text-[#A7F3D0]">
                      Deployed GET endpoint returned exact plain-text challenge. Next: verify &amp; save in Meta Developer Portal.
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#FCA5A5]">{webhookTestResult.error}</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Security & Cryptography Status */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#34D399]" />
            <span className="text-xs font-semibold text-[#F5F5F5] uppercase tracking-wider font-mono">
              Cryptographic Security &amp; Token Vault
            </span>
          </div>
          <Badge variant="success">Active Protection</Badge>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-lg bg-[#141414] border border-[#222222]">
              <span className="text-[#737373] block mb-1 font-mono uppercase text-[10px]">
                Encryption Algorithm
              </span>
              <span className="font-semibold text-[#F5F5F5] font-mono">
                AES-256-GCM (Authenticated)
              </span>
              <p className="text-[#737373] mt-1 text-[11px]">
                Both Instagram and Facebook Page tokens are encrypted server-side using a 256-bit key and 16-byte authentication tag.
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#141414] border border-[#222222]">
              <span className="text-[#737373] block mb-1 font-mono uppercase text-[10px]">
                Zero-Leak &amp; Platform Isolation
              </span>
              <span className="font-semibold text-[#F5F5F5] font-mono">
                Separate Endpoints &amp; Verify Secrets
              </span>
              <p className="text-[#737373] mt-1 text-[11px]">
                <code>META_VERIFY_TOKEN</code> and <code>FACEBOOK_VERIFY_TOKEN</code> are validated independently and never leak in browser bundles.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Workspace Profile */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#A3A3A3]" />
            <span className="text-xs font-semibold text-[#F5F5F5] uppercase tracking-wider font-mono">
              Workspace Profile
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[#737373] mb-1 font-mono text-[11px]">
                Workspace Name
              </label>
              <div className="p-2.5 rounded-lg bg-[#0A0A0A] border border-[#222222] text-[#F5F5F5]">
                Asrii Automation Studio
              </div>
            </div>
            <div>
              <label className="block text-[#737373] mb-1 font-mono text-[11px]">
                Workspace Slug
              </label>
              <div className="p-2.5 rounded-lg bg-[#0A0A0A] border border-[#222222] font-mono text-[#A3A3A3]">
                asrii-studio
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
