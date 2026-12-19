import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";

vi.mock("../lib/db", () => ({
  prisma: {
    connectedAccount: { findFirst: vi.fn() },
    workspace: { findFirst: vi.fn() },
    webhookEvent: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    workflow: { findMany: vi.fn() },
  },
}));

vi.mock("../lib/engine/executor", () => ({
  executeWorkflow: vi.fn(),
}));

import { prisma } from "../lib/db";
import { executeWorkflow } from "../lib/engine/executor";
import { GET, POST } from "../app/api/webhooks/instagram/route";
import { POST as testWebhookPost, GET as testWebhookGet } from "../app/api/settings/test-webhook/route";

const TEST_VERIFY_TOKEN = "asrii_automate_verify_token_test_999";
const TEST_APP_SECRET = "test_meta_app_secret_999888777";

function makeSignedRequest(body: string, secret = TEST_APP_SECRET, customSig?: string): NextRequest {
  const hmac = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return new NextRequest("https://asrii-automate.vercel.app/api/webhooks/instagram", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hub-signature-256": customSig ?? `sha256=${hmac}`,
      "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
    },
    body,
  });
}

describe("Webhook Route Handler (/api/webhooks/instagram)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("META_VERIFY_TOKEN", TEST_VERIFY_TOKEN);
    vi.stubEnv("META_APP_SECRET", TEST_APP_SECRET);
    vi.stubEnv("ENABLE_LIVE_META", "true");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("GET verification handshake", () => {
    it("returns 200 and exact hub.challenge as plain text for valid dotted params", async () => {
      const req = new NextRequest(
        `https://asrii-automate.vercel.app/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(TEST_VERIFY_TOKEN)}&hub.challenge=123456789`
      );
      const res = await GET(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/plain");
      expect(await res.text()).toBe("123456789");
    });

    it("returns 403 for incorrect verify token without leaking secrets", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const req = new NextRequest(
        "https://asrii-automate.vercel.app/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=wrong_secret_guess&hub.challenge=123456789"
      );
      const res = await GET(req);
      expect(res.status).toBe(403);
      const text = await res.text();
      expect(text).not.toContain(TEST_VERIFY_TOKEN);
      expect(text).not.toContain("wrong_secret_guess");
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(TEST_VERIFY_TOKEN);
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("wrong_secret_guess");
    });

    it("returns 403 when hub.verify_token is missing", async () => {
      const req = new NextRequest(
        "https://asrii-automate.vercel.app/api/webhooks/instagram?hub.mode=subscribe&hub.challenge=123456789"
      );
      const res = await GET(req);
      expect(res.status).toBe(403);
    });

    it("returns 403 when hub.challenge is missing", async () => {
      const req = new NextRequest(
        `https://asrii-automate.vercel.app/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(TEST_VERIFY_TOKEN)}`
      );
      const res = await GET(req);
      expect(res.status).toBe(403);
    });

    it("returns 403 when hub.mode is not subscribe", async () => {
      const req = new NextRequest(
        `https://asrii-automate.vercel.app/api/webhooks/instagram?hub.mode=unsubscribe&hub.verify_token=${encodeURIComponent(TEST_VERIFY_TOKEN)}&hub.challenge=123456789`
      );
      const res = await GET(req);
      expect(res.status).toBe(403);
    });

    it("fails closed with 403 when META_VERIFY_TOKEN is unset (never uses hardcoded fallback)", async () => {
      vi.stubEnv("META_VERIFY_TOKEN", "");
      const req = new NextRequest(
        "https://asrii-automate.vercel.app/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=asrii_automate_verify_token_dev&hub.challenge=123456789"
      );
      const res = await GET(req);
      expect(res.status).toBe(403);
    });
  });

  describe("POST webhook ingestion", () => {
    const samplePayload = JSON.stringify({
      object: "instagram",
      entry: [
        {
          id: "17841400000099999",
          time: 1730000000,
          changes: [
            {
              field: "comments",
              value: {
                id: "17987654321000001",
                text: "What is the price?",
                from: { id: "17841411122233344", username: "real_buyer" },
                media: { id: "17911122233344455" },
                created_time: 1730000000,
              },
            },
          ],
        },
      ],
    });

    it("rejects invalid x-hub-signature-256 with 401", async () => {
      const req = makeSignedRequest(samplePayload, TEST_APP_SECRET, "sha256=" + "0".repeat(64));
      const res = await POST(req);
      expect(res.status).toBe(401);
      expect(executeWorkflow).not.toHaveBeenCalled();
    });

    it("accepts valid signed events and dispatches active workflows", async () => {
      vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue({
        id: "acc_1",
        workspaceId: "ws_1",
        igUserId: "17841400000099999",
        igUsername: "brand_owner",
      } as never);
      vi.mocked(prisma.webhookEvent.findUnique).mockResolvedValue(null);
      vi.mocked(prisma.webhookEvent.create).mockResolvedValue({ id: "we_1" } as never);
      vi.mocked(prisma.webhookEvent.update).mockResolvedValue({ id: "we_1" } as never);
      vi.mocked(prisma.workflow.findMany).mockResolvedValue([{ id: "wf_1" }] as never);
      vi.mocked(executeWorkflow).mockResolvedValue({
        executionId: "ex_1",
        status: "SUCCESS",
        mode: "LIVE",
        workflowName: "Price",
        durationMs: 25,
        timeline: [],
        responsePayload: { status: "SUCCESS" },
      });

      const res = await POST(makeSignedRequest(samplePayload));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.received).toBe(true);
      expect(json.processed).toBe(1);
      expect(executeWorkflow).toHaveBeenCalledTimes(1);
      expect(executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: "wf_1",
          workspaceId: "ws_1",
          mode: "LIVE",
          connectedAccountId: "acc_1",
        })
      );
    });

    it("skips duplicate events idempotently without triggering duplicate replies", async () => {
      vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue({
        id: "acc_1",
        workspaceId: "ws_1",
        igUserId: "17841400000099999",
        igUsername: "brand_owner",
      } as never);
      vi.mocked(prisma.webhookEvent.findUnique).mockResolvedValue({
        id: "we_1",
        eventId: "evt_17841400000099999_17987654321000001",
        status: "PROCESSED",
      } as never);

      const res = await POST(makeSignedRequest(samplePayload));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.duplicates).toBe(1);
      expect(json.processed).toBe(0);
      expect(executeWorkflow).not.toHaveBeenCalled();
    });

    it("acknowledges with 200 OK even when workflow execution fails and allows safe retry", async () => {
      vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue({
        id: "acc_1",
        workspaceId: "ws_1",
        igUserId: "17841400000099999",
        igUsername: "brand_owner",
      } as never);
      vi.mocked(prisma.webhookEvent.findUnique).mockResolvedValue(null);
      vi.mocked(prisma.webhookEvent.create).mockResolvedValue({ id: "we_1" } as never);
      vi.mocked(prisma.webhookEvent.update).mockResolvedValue({ id: "we_1" } as never);
      vi.mocked(prisma.workflow.findMany).mockResolvedValue([{ id: "wf_1" }] as never);
      vi.mocked(executeWorkflow).mockRejectedValue(new Error("Transient failure"));

      const res = await POST(makeSignedRequest(samplePayload));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.received).toBe(true);
      expect(json.failed).toBe(1);
      expect(prisma.webhookEvent.update).toHaveBeenCalledWith({
        where: { eventId: "evt_17841400000099999_17987654321000001" },
        data: { status: "FAILED" },
      });
    });

    it("retries a FAILED webhook event safely without failing acknowledgment", async () => {
      vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue({
        id: "acc_1",
        workspaceId: "ws_1",
        igUserId: "17841400000099999",
        igUsername: "brand_owner",
      } as never);
      vi.mocked(prisma.webhookEvent.findUnique).mockResolvedValue({
        id: "we_1",
        eventId: "evt_17841400000099999_17987654321000001",
        status: "FAILED",
      } as never);
      vi.mocked(prisma.webhookEvent.update).mockResolvedValue({ id: "we_1" } as never);
      vi.mocked(prisma.workflow.findMany).mockResolvedValue([{ id: "wf_1" }] as never);
      vi.mocked(executeWorkflow).mockResolvedValue({
        executionId: "ex_retry",
        status: "SUCCESS",
        mode: "LIVE",
        workflowName: "Price",
        durationMs: 20,
        timeline: [],
        responsePayload: { status: "SUCCESS" },
      });

      const res = await POST(makeSignedRequest(samplePayload));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.processed).toBe(1);
      expect(executeWorkflow).toHaveBeenCalledTimes(1);
      expect(prisma.webhookEvent.update).toHaveBeenLastCalledWith({
        where: { eventId: "evt_17841400000099999_17987654321000001" },
        data: { status: "PROCESSED" },
      });
    });
  });

  describe("Settings Webhook Handshake Endpoint (/api/settings/test-webhook)", () => {
    it("GET returns configuration status without exposing META_VERIFY_TOKEN or META_APP_SECRET", async () => {
      const req = new NextRequest("https://asrii-automate.vercel.app/api/settings/test-webhook");
      const res = await testWebhookGet(req);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(TEST_VERIFY_TOKEN);
      expect(text).not.toContain(TEST_APP_SECRET);
      const json = JSON.parse(text);
      expect(json.verifyTokenConfigured).toBe(true);
      expect(json.appSecretConfigured).toBe(true);
      expect(json.callbackUrl).toBe("https://asrii-automate.vercel.app/api/webhooks/instagram");
    });

    it("POST tests the deployed GET endpoint via HTTP and never returns the secret", async () => {
      const fetchMock = vi.fn().mockImplementation(async (url: string) => {
        const parsed = new URL(url);
        const challenge = parsed.searchParams.get("hub.challenge") || "";
        const token = parsed.searchParams.get("hub.verify_token");
        if (token === TEST_VERIFY_TOKEN) {
          return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
        }
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
      });
      vi.stubGlobal("fetch", fetchMock);

      const req = new NextRequest("https://asrii-automate.vercel.app/api/settings/test-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json", host: "asrii-automate.vercel.app" },
        body: JSON.stringify({}),
      });
      const res = await testWebhookPost(req);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(TEST_VERIFY_TOKEN);
      const json = JSON.parse(text);
      expect(json.success).toBe(true);
      expect(json.exactChallengeMatch).toBe(true);
      expect(fetchMock.mock.calls[0][0]).toContain("https://asrii-automate.vercel.app/api/webhooks/instagram");

      vi.unstubAllGlobals();
    });
  });
});
