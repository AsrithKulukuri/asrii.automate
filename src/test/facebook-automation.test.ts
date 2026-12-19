import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";

interface MemFbPage {
  id: string;
  workspaceId: string;
  pageId: string;
  pageName: string;
  pageCategory?: string | null;
  pictureUrl?: string | null;
  encryptedAccessToken: string;
  iv: string;
  authTag: string;
  tokenExpiresAt: Date | null;
  scopes: string;
  isActive: boolean;
  isDefault: boolean;
  healthStatus: string;
  isDeveloperToken: boolean;
  webhookSubscribed: boolean;
  subscribedFields: string;
  createdAt: Date;
  updatedAt: Date;
}

interface MemWorkflow {
  id: string;
  workspaceId: string;
  platform: string;
  connectedAccountId: string | null;
  facebookPageId: string | null;
  name: string;
  isActive: boolean;
  triggerConfig: string;
  conditionConfig: string;
  actionConfig: string;
}

interface MemConversation {
  id: string;
  workspaceId: string;
  pageId: string;
  senderPsid: string;
  senderName?: string | null;
  lastUserMessageAt: Date | null;
  lastBotReplyAt?: Date | null;
  messageCount: number;
  handedOverToHuman: boolean;
  handoverReason?: string | null;
  handedOverAt?: Date | null;
}

const memStore = {
  connectedAccounts: [] as Array<Record<string, unknown>>,
  facebookPages: [] as MemFbPage[],
  workflows: [] as MemWorkflow[],
  webhookEvents: [] as Array<Record<string, unknown>>,
  executions: [] as Array<Record<string, unknown>>,
  messageLogs: [] as Array<Record<string, unknown>>,
  conversations: [] as MemConversation[],
  auditLogs: [] as Array<Record<string, unknown>>,
};

vi.mock("../lib/db", () => ({
  prisma: {
    connectedAccount: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          memStore.connectedAccounts.find((a) => {
            if (where.workspaceId && a.workspaceId !== where.workspaceId) return false;
            if (where.igUserId && typeof where.igUserId === "string" && a.igUserId !== where.igUserId) return false;
            if (where.isActive !== undefined && a.isActive !== where.isActive) return false;
            return true;
          }) || null
        );
      }),
    },
    facebookPage: {
      count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return memStore.facebookPages.filter((p) => {
          if (where.workspaceId && p.workspaceId !== where.workspaceId) return false;
          if (where.isActive !== undefined && p.isActive !== where.isActive) return false;
          return true;
        }).length;
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          memStore.facebookPages.find((p) => {
            if (where.id && p.id !== where.id) return false;
            if (where.workspaceId && p.workspaceId !== where.workspaceId) return false;
            if (where.pageId && p.pageId !== where.pageId) return false;
            if (where.isActive !== undefined && p.isActive !== where.isActive) return false;
            return true;
          }) || null
        );
      }),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return memStore.facebookPages.filter((p) => {
          if (where.workspaceId && p.workspaceId !== where.workspaceId) return false;
          if (where.id && p.id !== where.id) return false;
          return true;
        });
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { workspaceId_pageId: { workspaceId: string; pageId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const existing = memStore.facebookPages.find(
          (p) =>
            p.workspaceId === where.workspaceId_pageId.workspaceId &&
            p.pageId === where.workspaceId_pageId.pageId
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const row = {
          id: `fb_pg_${memStore.facebookPages.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        } as MemFbPage;
        memStore.facebookPages.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MemFbPage> }) => {
        const row = memStore.facebookPages.find((p) => p.id === where.id);
        if (row) Object.assign(row, data);
        return row || null;
      }),
    },
    messengerConversation: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_pageId_senderPsid: { workspaceId: string; pageId: string; senderPsid: string } } }) => {
        return (
          memStore.conversations.find(
            (c) =>
              c.workspaceId === where.workspaceId_pageId_senderPsid.workspaceId &&
              c.pageId === where.workspaceId_pageId_senderPsid.pageId &&
              c.senderPsid === where.workspaceId_pageId_senderPsid.senderPsid
          ) || null
        );
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { workspaceId_pageId_senderPsid: { workspaceId: string; pageId: string; senderPsid: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const existing = memStore.conversations.find(
          (c) =>
            c.workspaceId === where.workspaceId_pageId_senderPsid.workspaceId &&
            c.pageId === where.workspaceId_pageId_senderPsid.pageId &&
            c.senderPsid === where.workspaceId_pageId_senderPsid.senderPsid
        );
        if (existing) {
          for (const [k, v] of Object.entries(update)) {
            if (k === "messageCount" && typeof v === "object" && v !== null && "increment" in v) {
              existing.messageCount += Number((v as { increment: number }).increment);
            } else {
              (existing as unknown as Record<string, unknown>)[k] = v;
            }
          }
          return existing;
        }
        const row = {
          id: `conv_${memStore.conversations.length + 1}`,
          messageCount: 1,
          handedOverToHuman: false,
          lastUserMessageAt: new Date(),
          ...create,
        } as MemConversation;
        memStore.conversations.push(row);
        return row;
      }),
    },
    workflow: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return memStore.workflows.filter((wf) => {
          if (wf.workspaceId !== where.workspaceId) return false;
          if (where.platform && wf.platform !== where.platform) return false;
          if (where.isActive !== undefined && wf.isActive !== where.isActive) return false;
          if (Array.isArray(where.OR)) {
            const orList = where.OR as Array<{ connectedAccountId?: string | null; facebookPageId?: string | null }>;
            return orList.some((clause) => {
              if ("connectedAccountId" in clause) {
                return wf.connectedAccountId === clause.connectedAccountId;
              }
              if ("facebookPageId" in clause) {
                return wf.facebookPageId === clause.facebookPageId;
              }
              return false;
            });
          }
          return true;
        });
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        const wf = memStore.workflows.find((w) => w.id === where.id);
        if (!wf) return null;
        return {
          ...wf,
          connectedAccount: wf.connectedAccountId
            ? memStore.connectedAccounts.find((a) => a.id === wf.connectedAccountId) || null
            : null,
          facebookPage: wf.facebookPageId
            ? memStore.facebookPages.find((p) => p.id === wf.facebookPageId) || null
            : null,
        };
      }),
    },
    webhookEvent: {
      findUnique: vi.fn(async ({ where }: { where: { eventId: string } }) => {
        return memStore.webhookEvents.find((e) => e.eventId === where.eventId) || null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `we_${memStore.webhookEvents.length + 1}`, ...data };
        memStore.webhookEvents.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { eventId: string }; data: Record<string, unknown> }) => {
        const row = memStore.webhookEvents.find((e) => e.eventId === where.eventId);
        if (row) Object.assign(row, data);
        return row || null;
      }),
    },
    workflowExecution: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `exec_${memStore.executions.length + 1}`, ...data };
        memStore.executions.push(row);
        return row;
      }),
    },
    messageLog: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          memStore.messageLogs.find((m) => {
            if (where.workspaceId && m.workspaceId !== where.workspaceId) return false;
            if (where.platform && m.platform !== where.platform) return false;
            if (where.commentId && m.commentId !== where.commentId) return false;
            if (where.status && m.status !== where.status) return false;
            return true;
          }) || null
        );
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `ml_${memStore.messageLogs.length + 1}`, sentAt: new Date(), ...data };
        memStore.messageLogs.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = memStore.messageLogs.find((m) => m.id === where.id);
        if (row) Object.assign(row, data);
        return row || null;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `al_${memStore.auditLogs.length + 1}`, ...data };
        memStore.auditLogs.push(row);
        return row;
      }),
    },
  },
}));

vi.mock("../lib/auth", () => ({
  getCurrentUser: vi.fn(),
  getOrCreateDemoSession: vi.fn(),
  DEMO_WORKSPACE_ID: "ws_roadfacing",
}));

import { encryptToken } from "../lib/crypto";
import { GET as fbWebhookGet, POST as fbWebhookPost } from "../app/api/webhooks/facebook/route";
import { POST as igWebhookPost } from "../app/api/webhooks/instagram/route";
import { POST as fbConnectPost } from "../app/api/meta/facebook/connect/route";
import { GET as fbMediaGet } from "../app/api/meta/facebook/media/route";
import { GET as fbOauthGet } from "../app/api/meta/facebook/oauth/route";
import { getCurrentUser } from "../lib/auth";
import { executeWorkflow } from "../lib/engine/executor";
import { executeFacebookWorkflow } from "../lib/engine/facebook-executor";
import { connectFacebookPageWithToken } from "../lib/meta/facebook/account-service";
import {
  discoverFacebookPagesFromUserToken,
  validateFacebookPagePermissions,
  verifyFacebookPageAccessToken,
} from "../lib/meta/facebook/api";
import { parseFacebookWebhookEvents } from "../lib/meta/facebook/webhooks";
import { WorkflowSchema } from "../lib/workflow-schema";

const FB_VERIFY_TOKEN = "fb_verify_secret_token_999";
const IG_VERIFY_TOKEN = "ig_verify_secret_token_111";
const FB_APP_SECRET = "fb_app_secret_super_secure_999";
const PAGE_ID = "871646052938222";
const RAW_PAGE_TOKEN = "EAA_TEST_PAGE_TOKEN_SECRET_VALUE_871646052938222";

function signFacebookPayload(rawBody: string, secret = FB_APP_SECRET): string {
  return "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

function makeSignedFbRequest(payload: unknown, secret = FB_APP_SECRET): NextRequest {
  const rawBody = JSON.stringify(payload);
  return new NextRequest("https://asrii-automate.vercel.app/api/webhooks/facebook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hub-signature-256": signFacebookPayload(rawBody, secret),
      "x-forwarded-for": "173.252.90.10",
    },
    body: rawBody,
  });
}

describe("Facebook Messenger & Page Automation Pipeline", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FACEBOOK_VERIFY_TOKEN", FB_VERIFY_TOKEN);
    vi.stubEnv("META_VERIFY_TOKEN", IG_VERIFY_TOKEN);
    vi.stubEnv("FACEBOOK_APP_ID", "999888777666555");
    vi.stubEnv("FACEBOOK_APP_SECRET", FB_APP_SECRET);
    vi.stubEnv("META_APP_SECRET", FB_APP_SECRET);
    vi.stubEnv("ENABLE_LIVE_FACEBOOK", "true");
    vi.stubEnv("ENABLE_LIVE_META", "true");
    vi.stubEnv(
      "TOKEN_ENCRYPTION_KEY",
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    );

    memStore.connectedAccounts = [];
    memStore.facebookPages = [];
    memStore.workflows = [];
    memStore.webhookEvents = [];
    memStore.executions = [];
    memStore.messageLogs = [];
    memStore.conversations = [];
    memStore.auditLogs = [];

    const enc = encryptToken(RAW_PAGE_TOKEN);
    memStore.facebookPages.push({
      id: "fb_pg_roadfacing",
      workspaceId: "ws_roadfacing",
      pageId: PAGE_ID,
      pageName: "roadfacing.com",
      pageCategory: "Website",
      pictureUrl: null,
      encryptedAccessToken: enc.encryptedAccessToken,
      iv: enc.iv,
      authTag: enc.authTag,
      tokenExpiresAt: null,
      scopes: "pages_messaging,pages_manage_metadata,pages_show_list,pages_read_engagement,pages_manage_engagement",
      isActive: true,
      isDefault: true,
      healthStatus: "HEALTHY",
      isDeveloperToken: true,
      webhookSubscribed: true,
      subscribedFields: "messages,messaging_postbacks,message_deliveries,message_reads,message_reactions,feed",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  // 1 & 2: Webhook GET Verification
  it("1-2. verifies GET handshake with FACEBOOK_VERIFY_TOKEN and rejects invalid/IG tokens with 403", async () => {
    const validReq = new NextRequest(
      `https://asrii-automate.vercel.app/api/webhooks/facebook?hub.mode=subscribe&hub.verify_token=${FB_VERIFY_TOKEN}&hub.challenge=fb_chal_98765`
    );
    const validRes = await fbWebhookGet(validReq);
    expect(validRes.status).toBe(200);
    expect(validRes.headers.get("content-type")).toContain("text/plain");
    expect(await validRes.text()).toBe("fb_chal_98765");

    // Reusing Instagram token must FAIL
    const igTokenReq = new NextRequest(
      `https://asrii-automate.vercel.app/api/webhooks/facebook?hub.mode=subscribe&hub.verify_token=${IG_VERIFY_TOKEN}&hub.challenge=fb_chal_98765`
    );
    const igTokenRes = await fbWebhookGet(igTokenReq);
    expect(igTokenRes.status).toBe(403);

    // Wrong token
    const badReq = new NextRequest(
      `https://asrii-automate.vercel.app/api/webhooks/facebook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123`
    );
    expect((await fbWebhookGet(badReq)).status).toBe(403);
  });

  // 3 & 4: HMAC Verification
  it("3-4. accepts valid HMAC signature and rejects invalid HMAC signature with 401", async () => {
    const badReq = makeSignedFbRequest(
      { object: "page", entry: [{ id: PAGE_ID, time: Date.now(), messaging: [] }] },
      "wrong_secret"
    );
    const badRes = await fbWebhookPost(badReq);
    expect(badRes.status).toBe(401);

    const goodReq = makeSignedFbRequest({
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          time: Date.now(),
          messaging: [
            {
              sender: { id: "900123456789" },
              recipient: { id: PAGE_ID },
              timestamp: Date.now(),
              delivery: { mids: ["mid_deliv_1"], watermark: Date.now() },
            },
          ],
        },
      ],
    });
    const goodRes = await fbWebhookPost(goodReq);
    expect(goodRes.status).toBe(200);
    const json = await goodRes.json();
    expect(json.received).toBe(true);
    expect(json.processed).toBe(1);
  });

  // 5, 7, 8, 9: Incoming Messenger Message + Keyword Matching + Automated Reply + Idempotency + Echo Loop Guard
  it("5,7,8,9. processes Messenger message, matches keywords, dispatches Graph reply, prevents echo & duplicate delivery", async () => {
    memStore.workflows.push({
      id: "wf_fb_price",
      workspaceId: "ws_roadfacing",
      platform: "FACEBOOK",
      connectedAccountId: null,
      facebookPageId: "fb_pg_roadfacing",
      name: "FB Messenger Price & Booking Bot",
      isActive: true,
      triggerConfig: JSON.stringify({ type: "MESSENGER_MESSAGE", pageId: PAGE_ID }),
      conditionConfig: JSON.stringify({
        matchType: "CONTAINS_ANY",
        keywords: ["price", "location", "booking", "timing", "contact", "offers"],
        excludedKeywords: ["spam"],
        caseSensitive: false,
      }),
      actionConfig: JSON.stringify({
        type: "MESSENGER_REPLY",
        dmEnabled: true,
        template: "Hi {{name}}! Pricing starts at $49/mo. Booking hours: 9AM-6PM.",
      }),
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ recipient_id: "900123456789", message_id: "m_fb_msg_101" }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const payload = {
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          time: Math.floor(Date.now() / 1000),
          messaging: [
            {
              sender: { id: "900123456789" },
              recipient: { id: PAGE_ID },
              timestamp: Date.now(),
              message: {
                mid: "m_incoming_price_1",
                text: "Hello! Can you share pricing and booking timing?",
              },
            },
            {
              // Page self-echo must be ignored
              sender: { id: PAGE_ID },
              recipient: { id: "900123456789" },
              timestamp: Date.now(),
              message: {
                mid: "m_echo_ignore_1",
                text: "Auto-echoed text",
                is_echo: true,
              },
            },
          ],
        },
      ],
    };

    const res1 = await fbWebhookPost(makeSignedFbRequest(payload));
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(json1.processed).toBe(1);
    expect(json1.ignored).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain(`https://graph.facebook.com/`);
    expect(fetchMock.mock.calls[0][0]).toContain(`/${PAGE_ID}/messages`);
    expect(memStore.messageLogs).toHaveLength(1);
    expect(memStore.messageLogs[0].platform).toBe("FACEBOOK");

    // Duplicate delivery (both incoming message + self-echo eventIds were recorded on delivery #1)
    const res2 = await fbWebhookPost(makeSignedFbRequest(payload));
    const json2 = await res2.json();
    expect(json2.duplicates).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Welcome + Default fallback + Handover behavior
  it("runs Default Fallback ONLY when no keyword workflow matches and pauses automation during Human Handover", async () => {
    memStore.workflows.push(
      {
        id: "wf_fb_kw",
        workspaceId: "ws_roadfacing",
        platform: "FACEBOOK",
        connectedAccountId: null,
        facebookPageId: "fb_pg_roadfacing",
        name: "Keyword Offers",
        isActive: true,
        triggerConfig: JSON.stringify({ type: "MESSENGER_MESSAGE" }),
        conditionConfig: JSON.stringify({ matchType: "CONTAINS_ANY", keywords: ["offers"] }),
        actionConfig: JSON.stringify({ type: "MESSENGER_REPLY", template: "20% off today!" }),
      },
      {
        id: "wf_fb_default",
        workspaceId: "ws_roadfacing",
        platform: "FACEBOOK",
        connectedAccountId: null,
        facebookPageId: "fb_pg_roadfacing",
        name: "Default Reply",
        isActive: true,
        triggerConfig: JSON.stringify({ type: "MESSENGER_DEFAULT" }),
        conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
        actionConfig: JSON.stringify({ type: "MESSENGER_REPLY", template: "Thanks! We will get right back to you." }),
      }
    );

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ recipient_id: "900123456799", message_id: "m_fb_def_1" }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    // Unmatched keyword triggers Default Fallback once
    const unmatchedRes = await fbWebhookPost(
      makeSignedFbRequest({
        object: "page",
        entry: [
          {
            id: PAGE_ID,
            time: Date.now(),
            messaging: [
              {
                sender: { id: "900123456799" },
                recipient: { id: PAGE_ID },
                timestamp: Date.now(),
                message: { mid: "m_unmatched_1", text: "Just saying hello there!" },
              },
            ],
          },
        ],
      })
    );
    expect((await unmatchedRes.json()).processed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).message.text).toContain("right back to you");

    // When conversation is handed over to human, bot must stay silent
    memStore.conversations.push({
      id: "conv_handover",
      workspaceId: "ws_roadfacing",
      pageId: PAGE_ID,
      senderPsid: "900888777666",
      lastUserMessageAt: new Date(),
      messageCount: 2,
      handedOverToHuman: true,
    });

    await fbWebhookPost(
      makeSignedFbRequest({
        object: "page",
        entry: [
          {
            id: PAGE_ID,
            time: Date.now(),
            messaging: [
              {
                sender: { id: "900888777666" },
                recipient: { id: PAGE_ID },
                timestamp: Date.now(),
                message: { mid: "m_handover_1", text: "Are any offers available?" },
              },
            ],
          },
        ],
      })
    );
    // Still 1 call — handover paused automation cleanly
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // 6: Facebook Comment Event (public reply + private Messenger reply)
  it("6. processes Facebook Page comment event using Facebook Graph endpoints and ignores self-comment loop", async () => {
    memStore.workflows.push({
      id: "wf_fb_comment",
      workspaceId: "ws_roadfacing",
      platform: "FACEBOOK",
      connectedAccountId: null,
      facebookPageId: "fb_pg_roadfacing",
      name: "FB Comment Auto-Responder",
      isActive: true,
      triggerConfig: JSON.stringify({ type: "FACEBOOK_COMMENT" }),
      conditionConfig: JSON.stringify({ matchType: "CONTAINS_ANY", keywords: ["contact"] }),
      actionConfig: JSON.stringify({
        type: "FACEBOOK_COMMENT_REPLY",
        dmEnabled: true,
        template: "Hi {{name}}! Sent our contact details in Messenger.",
        publicReplyEnabled: true,
        publicReplyTemplates: ["Check Messenger for our contact details!"],
      }),
    });

    const fetchMock = vi
      .fn()
      // 1. Private Messenger reply to comment_id
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ recipient_id: "900555111222", message_id: "m_fb_priv_1" }), { status: 200 })
      )
      // 2. Public Facebook comment reply POST /{comment_id}/comments
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "871646052938222_999111" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const commentPayload = {
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          time: Math.floor(Date.now() / 1000),
          changes: [
            {
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                comment_id: "871646052938222_444555666",
                post_id: "871646052938222_111222333",
                message: "Please share your contact info!",
                from: { id: "900555111222", name: "Priya Buyer" },
                created_time: Math.floor(Date.now() / 1000),
              },
            },
            {
              // Self-comment from the Page itself must be ignored
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                comment_id: "871646052938222_777888999",
                post_id: "871646052938222_111222333",
                message: "Check Messenger for our contact details!",
                from: { id: PAGE_ID, name: "roadfacing.com" },
                created_time: Math.floor(Date.now() / 1000),
              },
            },
          ],
        },
      ],
    };

    const res = await fbWebhookPost(makeSignedFbRequest(commentPayload));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.processed).toBe(1);
    expect(json.ignored).toBe(1);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain(`/${PAGE_ID}/messages`);
    expect(fetchMock.mock.calls[1][0]).toContain("/871646052938222_444555666/comments");
  });

  // 10 & 15: Unknown Facebook Page & Multi-Workspace Isolation
  it("10,15. rejects unknown Facebook Page and enforces strict multi-workspace isolation", async () => {
    // Workspace 2 workflow must NEVER execute when Workspace 1's Page receives an event
    memStore.workflows.push({
      id: "wf_other_workspace",
      workspaceId: "ws_competitor",
      platform: "FACEBOOK",
      connectedAccountId: null,
      facebookPageId: null,
      name: "Other Workspace Bot",
      isActive: true,
      triggerConfig: JSON.stringify({ type: "MESSENGER_MESSAGE" }),
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
      actionConfig: JSON.stringify({ type: "MESSENGER_REPLY", template: "Wrong tenant!" }),
    });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // Unknown Page ID
    const unknownRes = await fbWebhookPost(
      makeSignedFbRequest({
        object: "page",
        entry: [
          {
            id: "999000111222333",
            time: Date.now(),
            messaging: [
              {
                sender: { id: "900111222" },
                recipient: { id: "999000111222333" },
                timestamp: Date.now(),
                message: { mid: "m_unknown_page", text: "hi" },
              },
            ],
          },
        ],
      })
    );
    expect((await unknownRes.json()).unmapped).toBe(1);

    // Valid ws_roadfacing Page event must NOT touch ws_competitor workflow
    await fbWebhookPost(
      makeSignedFbRequest({
        object: "page",
        entry: [
          {
            id: PAGE_ID,
            time: Date.now(),
            messaging: [
              {
                sender: { id: "900111222" },
                recipient: { id: PAGE_ID },
                timestamp: Date.now(),
                message: { mid: "m_tenant_iso", text: "hi" },
              },
            ],
          },
        ],
      })
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // 11, 12, 16: Invalid Token, Missing Permissions & Meta API Failures
  it("11,12,16. blocks invalid/expired tokens & missing permissions, classifies Meta API errors, and never leaks tokens", async () => {
    // Missing pages_messaging permission detected by validateFacebookPagePermissions
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              is_valid: true,
              type: "PAGE",
              scopes: ["pages_show_list", "pages_read_engagement"],
              expires_at: 0,
            },
          }),
          { status: 200 }
        )
      )
    );

    const permCheck = await validateFacebookPagePermissions(RAW_PAGE_TOKEN, PAGE_ID);
    expect(permCheck.valid).toBe(false);
    expect(permCheck.missingScopes).toContain("pages_messaging");
    expect(permCheck.missingScopes).toContain("pages_manage_metadata");

    // Live execution handles expired Page token error #190 and persists FAILED status without leaking token
    memStore.workflows.push({
      id: "wf_fb_fail",
      workspaceId: "ws_roadfacing",
      platform: "FACEBOOK",
      connectedAccountId: null,
      facebookPageId: "fb_pg_roadfacing",
      name: "Live Error Test",
      isActive: true,
      triggerConfig: JSON.stringify({ type: "MESSENGER_MESSAGE" }),
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
      actionConfig: JSON.stringify({ type: "MESSENGER_REPLY", template: "Hi there!" }),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: "Error validating access token: Session has expired.",
              type: "OAuthException",
              code: 190,
              error_subcode: 463,
            },
          }),
          { status: 400 }
        )
      )
    );

    const execRes = await executeFacebookWorkflow({
      workflowId: "wf_fb_fail",
      workspaceId: "ws_roadfacing",
      mode: "LIVE",
      event: {
        kind: "MESSAGE_RECEIVED",
        pageId: PAGE_ID,
        senderId: "900777888999",
        senderName: "Tester",
        text: "price?",
      },
    });

    expect(execRes.status).toBe("FAILED");
    expect(execRes.errorMessage).toContain("Expired");
    expect(JSON.stringify(execRes)).not.toContain(RAW_PAGE_TOKEN);
    expect(memStore.facebookPages[0].healthStatus).toBe("EXPIRED");
    expect(memStore.executions).toHaveLength(1);
    expect(memStore.executions[0].platform).toBe("FACEBOOK");
  });

  // 13 & 14: Cross-Platform Workflow Isolation (IG <-> FB)
  it("13-14. strictly prevents Facebook workflows from running Instagram events and vice versa", async () => {
    memStore.workflows.push(
      {
        id: "wf_fb_only",
        workspaceId: "ws_roadfacing",
        platform: "FACEBOOK",
        connectedAccountId: null,
        facebookPageId: "fb_pg_roadfacing",
        name: "Facebook Only Bot",
        isActive: true,
        triggerConfig: JSON.stringify({ type: "MESSENGER_MESSAGE" }),
        conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
        actionConfig: JSON.stringify({ type: "MESSENGER_REPLY", template: "FB Reply" }),
      },
      {
        id: "wf_ig_only",
        workspaceId: "ws_roadfacing",
        platform: "INSTAGRAM",
        connectedAccountId: "ig_acc_1",
        facebookPageId: null,
        name: "Instagram Only Bot",
        isActive: true,
        triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED" }),
        conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
        actionConfig: JSON.stringify({ type: "PRIVATE_REPLY", template: "IG Reply" }),
      }
    );

    const encIg = encryptToken("IGAA_TEST_TOKEN_SECRET_VALUE");
    memStore.connectedAccounts.push({
      id: "ig_acc_1",
      workspaceId: "ws_roadfacing",
      igUserId: "17841405620255773",
      igUsername: "roadfacing",
      isActive: true,
      healthStatus: "HEALTHY",
      scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
      encryptedAccessToken: encIg.encryptedAccessToken,
      iv: encIg.iv,
      authTag: encIg.authTag,
    });

    // Direct engine isolation guards
    const fbInIg = await executeWorkflow({
      workflowId: "wf_fb_only",
      workspaceId: "ws_roadfacing",
      mode: "MOCK",
      event: { postId: "p1", commentId: "c1", username: "u1", text: "price" },
    });
    expect(fbInIg.status).toBe("FAILED");
    expect(fbInIg.errorMessage).toContain("FACEBOOK workflow");

    const igInFb = await executeFacebookWorkflow({
      workflowId: "wf_ig_only",
      workspaceId: "ws_roadfacing",
      mode: "MOCK",
      event: { kind: "MESSAGE_RECEIVED", pageId: PAGE_ID, senderId: "psid1", senderName: "u1", text: "price" },
    });
    expect(igInFb.status).toBe("FAILED");
    expect(igInFb.errorMessage).toContain("Non-FACEBOOK workflow");

    // Cross-platform webhook rejection: Instagram payload sent to Facebook webhook must return 400
    const igToFbWebhook = await fbWebhookPost(
      makeSignedFbRequest({
        object: "instagram",
        entry: [{ id: "17841405620255773", time: Date.now(), changes: [] }],
      })
    );
    expect(igToFbWebhook.status).toBe(400);

    // Valid Messenger event on /api/webhooks/facebook ONLY runs wf_fb_only (not wf_ig_only)
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ recipient_id: "900111999", message_id: "m_iso_ok" }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    await fbWebhookPost(
      makeSignedFbRequest({
        object: "page",
        entry: [
          {
            id: PAGE_ID,
            time: Date.now(),
            messaging: [
              {
                sender: { id: "900111999" },
                recipient: { id: PAGE_ID },
                timestamp: Date.now(),
                message: { mid: "m_iso_1", text: "hello" },
              },
            ],
          },
        ],
      })
    );

    expect(memStore.executions).toHaveLength(1);
    expect(memStore.executions[0].workflowId).toBe("wf_fb_only");

    // Valid IG comment event on /api/webhooks/instagram ONLY runs wf_ig_only
    await igWebhookPost(
      makeSignedFbRequest({
        object: "instagram",
        entry: [
          {
            id: "17841405620255773",
            time: Date.now(),
            changes: [
              {
                field: "comments",
                value: {
                  id: "17900000000000999",
                  text: "hello ig",
                  from: { id: "999111222", username: "ig_user" },
                  media: { id: "17900000000000111" },
                },
              },
            ],
          },
        ],
      })
    );

    expect(memStore.executions).toHaveLength(2);
    expect(memStore.executions[1].workflowId).toBe("wf_ig_only");
  });

  // Page connection, AES-256-GCM encryption, ID conflict check, no token exposure
  it("encrypts connected Facebook Page (roadfacing.com 871646052938222) and rejects Instagram ID collision", async () => {
    memStore.facebookPages = [];
    memStore.connectedAccounts.push({
      id: "ig_1",
      workspaceId: "ws_roadfacing",
      igUserId: "17841405620255773",
      igUsername: "roadfacing",
      isActive: true,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/debug_token")) {
          return new Response(
            JSON.stringify({
              data: {
                is_valid: true,
                type: "PAGE",
                scopes: [
                  "pages_messaging",
                  "pages_manage_metadata",
                  "pages_show_list",
                  "pages_read_engagement",
                ],
                expires_at: 0,
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes("/me?fields=id,name")) {
          return new Response(JSON.stringify({ id: PAGE_ID, name: "roadfacing.com" }), { status: 200 });
        }
        if (url.includes(`/${PAGE_ID}?fields=category`)) {
          return new Response(JSON.stringify({ category: "Website" }), { status: 200 });
        }
        if (url.includes(`/${PAGE_ID}/subscribed_apps`)) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      })
    );

    const connected = await connectFacebookPageWithToken({
      workspaceId: "ws_roadfacing",
      userId: "usr_1",
      accessToken: RAW_PAGE_TOKEN,
      requestedPageId: PAGE_ID,
      requestedPageName: "roadfacing.com",
      isDeveloperToken: true,
    });

    expect(connected.page.pageId).toBe(PAGE_ID);
    expect(connected.page.pageName).toBe("roadfacing.com");
    expect(JSON.stringify(connected)).not.toContain(RAW_PAGE_TOKEN);
    expect(memStore.facebookPages[0].encryptedAccessToken).not.toContain(RAW_PAGE_TOKEN);
  });

  // Regression tests confirming direct Page Access Token validation never calls /me/accounts
  it("validates Page Access Tokens directly via graph.facebook.com/v26.0/me?fields=id,name and NEVER calls /me/accounts", async () => {
    memStore.facebookPages = [];
    vi.stubEnv("FACEBOOK_GRAPH_API_VERSION", "v26.0");

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      expect(url).toContain("https://graph.facebook.com/v26.0/");
      expect(url).not.toContain("graph.instagram.com");
      expect(url).not.toContain("/me/accounts");
      expect(url).not.toContain("/me/permissions");

      if (url.includes("/debug_token")) {
        // Even when debug_token fails (e.g. app mismatch), direct /me?fields=id,name must still succeed cleanly
        return new Response(
          JSON.stringify({
            error: { message: "App mismatch", type: "OAuthException", code: 100 },
          }),
          { status: 400 }
        );
      }
      if (url === "https://graph.facebook.com/v26.0/me?fields=id,name") {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(
          `Bearer ${RAW_PAGE_TOKEN}`
        );
        return new Response(JSON.stringify({ id: PAGE_ID, name: "roadfacing.com" }), { status: 200 });
      }
      if (url.includes(`/${PAGE_ID}?fields=category`)) {
        return new Response(JSON.stringify({ category: "Website" }), { status: 200 });
      }
      if (url.includes(`/${PAGE_ID}?fields=id,name`)) {
        return new Response(JSON.stringify({ id: PAGE_ID, name: "roadfacing.com" }), { status: 200 });
      }
      if (url.includes(`/${PAGE_ID}/conversations`)) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.includes(`/${PAGE_ID}/subscribed_apps`)) {
        return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
      }
      if (url.includes(`/${PAGE_ID}/posts`)) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "usr_1",
      email: "dev@asrii.test",
      name: "Dev",
      workspaceId: "ws_roadfacing",
      workspaceName: "Roadfacing",
      role: "OWNER",
      isDemo: false,
    });

    const req = new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accessToken: RAW_PAGE_TOKEN,
        pageId: PAGE_ID,
        pageName: "roadfacing.com",
      }),
    });
    const res = await fbConnectPost(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.page.pageId).toBe(PAGE_ID);
    expect(json.page.pageName).toBe("roadfacing.com");
    expect(JSON.stringify(json)).not.toContain(RAW_PAGE_TOKEN);

    const calledUrls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calledUrls).toContain("https://graph.facebook.com/v26.0/me?fields=id,name");
    expect(calledUrls.some((u) => u.includes("/me/accounts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/me/permissions"))).toBe(false);

    // Rejects a User Access Token when submitted in direct Page Token mode
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { is_valid: true, type: "USER", scopes: ["pages_show_list"] },
          }),
          { status: 200 }
        )
      )
    );
    await expect(
      verifyFacebookPageAccessToken("EAAB_USER_TOKEN_WRONG_TYPE")
    ).rejects.toThrow(/User Access Token instead of a Page Access Token/i);
  });

  it("calls graph.facebook.com/me/accounts for explicit User Access Tokens (OAuth/multi-page) and requests all 4 required scopes", async () => {
    const consoleInfoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // 1. OAuth authorization URL verification
    const oauthReq = new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/oauth");
    const oauthRes = await fbOauthGet(oauthReq);
    expect(oauthRes.status).toBe(307);
    const location = oauthRes.headers.get("location") || "";
    const authUrl = new URL(location);
    expect(authUrl.origin).toBe("https://www.facebook.com");
    expect(authUrl.searchParams.get("scope")).toContain("pages_show_list");
    expect(authUrl.searchParams.get("scope")).toContain("pages_messaging");
    expect(authUrl.searchParams.get("scope")).toContain("pages_manage_metadata");
    expect(authUrl.searchParams.get("scope")).toContain("pages_read_engagement");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(
      "https://asrii-automate.vercel.app/api/meta/facebook/callback"
    );

    // 2. User Access Token calls graph.facebook.com/me/accounts and supports multi-page selection
    const userToken = "EAAB_USER_TOKEN_SECRET_XYZ123456";
    const pageTokenFromAccounts = "EAAB_DERIVED_PAGE_TOKEN_SECRET_789";

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      expect(url).toContain("https://graph.facebook.com");
      expect(url).not.toContain("graph.instagram.com");

      if (url.includes("/debug_token")) {
        return new Response(
          JSON.stringify({
            data: {
              is_valid: true,
              type: "USER",
              scopes: [
                "pages_show_list",
                "pages_messaging",
                "pages_manage_metadata",
                "pages_read_engagement",
              ],
              expires_at: 0,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/me/accounts")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: PAGE_ID,
                name: "roadfacing.com",
                category: "Website",
                access_token: pageTokenFromAccounts,
              },
              {
                id: "998877665544332",
                name: "Second Brand Page",
                category: "Brand",
                access_token: "EAAB_SECOND_PAGE_TOKEN",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const discovered = await discoverFacebookPagesFromUserToken(userToken);
    expect(discovered.tokenType).toBe("USER");
    expect(discovered.pages).toHaveLength(2);
    expect(discovered.pages[0].id).toBe(PAGE_ID);
    expect(discovered.pages[0].accessToken).toBe(pageTokenFromAccounts);

    // Logs must never leak access tokens or secrets
    const allLogs = [
      ...consoleInfoSpy.mock.calls.flat().map((x) => JSON.stringify(x)),
      ...consoleWarnSpy.mock.calls.flat().map((x) => JSON.stringify(x)),
    ].join(" ");
    expect(allLogs).not.toContain(userToken);
    expect(allLogs).not.toContain(FB_APP_SECRET);
  });

  it("uses Page ID as primary identity, accepts Page name formatting differences (roadfacing vs roadfacing.com), and stores Meta's canonical name", async () => {
    memStore.facebookPages = [];
    vi.stubEnv("FACEBOOK_GRAPH_API_VERSION", "v26.0");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/debug_token")) {
          return new Response(
            JSON.stringify({
              data: {
                is_valid: true,
                type: "PAGE",
                profile_id: PAGE_ID,
                scopes: [
                  "pages_messaging",
                  "pages_manage_metadata",
                  "pages_show_list",
                  "pages_read_engagement",
                ],
                expires_at: 0,
              },
            }),
            { status: 200 }
          );
        }
        if (url === "https://graph.facebook.com/v26.0/me?fields=id,name") {
          return new Response(JSON.stringify({ id: PAGE_ID, name: "roadfacing.com" }), {
            status: 200,
          });
        }
        if (url.includes(`/${PAGE_ID}?fields=category`)) {
          return new Response(JSON.stringify({ category: "Website" }), { status: 200 });
        }
        if (url.includes(`/${PAGE_ID}/subscribed_apps`)) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      })
    );

    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "usr_1",
      email: "dev@asrii.test",
      name: "Dev",
      workspaceId: "ws_roadfacing",
      workspaceName: "Roadfacing",
      role: "OWNER",
      isDemo: false,
    });

    // 1. Repro case: client passes configured pageId 871646052938222 and pageName "roadfacing"
    //    while Meta returns "roadfacing.com" -> MUST succeed and store "roadfacing.com"
    const resExactIdDiffName = await fbConnectPost(
      new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: RAW_PAGE_TOKEN,
          pageId: PAGE_ID,
          pageName: "roadfacing",
        }),
      })
    );
    expect(resExactIdDiffName.status).toBe(200);
    const json1 = await resExactIdDiffName.json();
    expect(json1.success).toBe(true);
    expect(json1.page.pageId).toBe(PAGE_ID);
    expect(json1.page.pageName).toBe("roadfacing.com");
    expect(memStore.facebookPages[0].pageName).toBe("roadfacing.com");
    expect(memStore.facebookPages[0].encryptedAccessToken).not.toContain(RAW_PAGE_TOKEN);

    // 2. Omitting pageId with formatted hint "Roadfacing" also succeeds & stores canonical "roadfacing.com"
    const resNoIdDiffName = await fbConnectPost(
      new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: RAW_PAGE_TOKEN,
          pageName: "Roadfacing",
        }),
      })
    );
    expect(resNoIdDiffName.status).toBe(200);
    const json2 = await resNoIdDiffName.json();
    expect(json2.page.pageName).toBe("roadfacing.com");

    // 3. Wrong Page ID MUST still be rejected
    const resWrongId = await fbConnectPost(
      new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: RAW_PAGE_TOKEN,
          pageId: "999999999999999",
          pageName: "roadfacing.com",
        }),
      })
    );
    expect(resWrongId.status).toBe(400);
    const jsonWrongId = await resWrongId.json();
    expect(jsonWrongId.error).toMatch(/Facebook Page ID mismatch/i);

    // 4. Token ownership mismatch (debug_token profile_id != /me id) MUST still be rejected
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/debug_token")) {
          return new Response(
            JSON.stringify({
              data: {
                is_valid: true,
                type: "PAGE",
                profile_id: "111222333444555",
                scopes: ["pages_messaging"],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ id: PAGE_ID, name: "roadfacing.com" }), {
          status: 200,
        });
      })
    );
    await expect(
      verifyFacebookPageAccessToken(RAW_PAGE_TOKEN, { expectedPageId: PAGE_ID })
    ).rejects.toThrow(/ownership mismatch/i);

    // 5. USER token single-page /me/accounts with formatted hint "roadfacing" still connects "roadfacing.com"
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/debug_token")) {
          return new Response(
            JSON.stringify({
              data: {
                is_valid: true,
                type: "USER",
                scopes: [
                  "pages_messaging",
                  "pages_manage_metadata",
                  "pages_show_list",
                  "pages_read_engagement",
                ],
                expires_at: 0,
              },
            }),
            { status: 200 }
          );
        }
        if (url.includes("/me/accounts")) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: PAGE_ID,
                  name: "roadfacing.com",
                  category: "Website",
                  access_token: RAW_PAGE_TOKEN,
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes(`/${PAGE_ID}/subscribed_apps`)) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      })
    );

    const resUserSinglePage = await fbConnectPost(
      new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: "EAAB_USER_SINGLE_PAGE_TOKEN_123",
          tokenKind: "USER",
          pageName: "roadfacing",
        }),
      })
    );
    expect(resUserSinglePage.status).toBe(200);
    const jsonUserSingle = await resUserSinglePage.json();
    expect(jsonUserSingle.page.pageId).toBe(PAGE_ID);
    expect(jsonUserSingle.page.pageName).toBe("roadfacing.com");
  });

  it("loads both Facebook Page Posts and Reels and executes per-Post/Reel rules across composite and bare IDs", async () => {
    const REEL_ID = "555666777888";
    const COMPOSITE_REEL_ID = `${PAGE_ID}_${REEL_ID}`;
    const POST_ID = `${PAGE_ID}_111222333444`;
    const OTHER_POST_ID = `${PAGE_ID}_999000111222`;

    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "usr_1",
      email: "dev@asrii.test",
      name: "Dev",
      workspaceId: "ws_roadfacing",
      workspaceName: "Roadfacing",
      role: "OWNER",
      isDemo: false,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes(`/${PAGE_ID}/posts`)) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: COMPOSITE_REEL_ID,
                  message: "New product launch reel",
                  created_time: "2026-12-19T10:00:00+0000",
                  permalink_url: `https://www.facebook.com/reel/${REEL_ID}/`,
                  full_picture: "https://cdn.example.com/reel-thumb.jpg",
                  comments: { summary: { total_count: 14 } },
                },
                {
                  id: POST_ID,
                  message: "Roadfacing Photo Offer",
                  created_time: "2026-12-18T10:00:00+0000",
                  permalink_url: `https://www.facebook.com/${PAGE_ID}/posts/111222333444`,
                  full_picture: "https://cdn.example.com/post-photo.jpg",
                  attachments: { data: [{ media_type: "photo", type: "photo" }] },
                  comments: { summary: { total_count: 4 } },
                },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes(`/${PAGE_ID}/video_reels`)) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: REEL_ID,
                  description: "New product launch reel",
                  created_time: "2026-12-19T10:00:00+0000",
                  permalink_url: `https://www.facebook.com/reel/${REEL_ID}/`,
                  thumbnails: { data: [{ uri: "https://cdn.example.com/reel-preferred.jpg", is_preferred: true }] },
                },
                {
                  id: "444333222111",
                  description: "Standalone Reel Only",
                  created_time: "2026-12-17T10:00:00+0000",
                  permalink_url: "https://www.facebook.com/reel/444333222111/",
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      })
    );

    const mediaRes = await fbMediaGet(
      new NextRequest("https://asrii-automate.vercel.app/api/meta/facebook/media?limit=24")
    );
    expect(mediaRes.status).toBe(200);
    const mediaJson = await mediaRes.json();
    expect(mediaJson.connected).toBe(true);
    expect(mediaJson.counts).toEqual({ all: 3, reels: 2, posts: 1 });
    expect(mediaJson.posts[0].id).toBe(COMPOSITE_REEL_ID);
    expect(mediaJson.posts[0].mediaProductType).toBe("REELS");
    expect(mediaJson.posts[0].mediaType).toBe("REEL");

    // Validate WorkflowSchema accepts selectedMedia + per-Post/Reel postRules on FACEBOOK
    const parsed = WorkflowSchema.parse({
      platform: "FACEBOOK",
      facebookPageId: "fb_pg_roadfacing",
      name: "Roadfacing Reels & Posts Automation",
      isActive: true,
      triggerConfig: {
        type: "FACEBOOK_COMMENT",
        pageId: PAGE_ID,
        postIds: [REEL_ID, POST_ID],
        selectedMedia: [{ id: REEL_ID, mediaType: "REEL", mediaProductType: "REELS" }],
      },
      conditionConfig: {
        matchType: "CONTAINS_ANY",
        keywords: ["price"],
        excludedKeywords: ["spam"],
        postIds: [REEL_ID, POST_ID],
        postRules: [
          {
            postId: REEL_ID,
            enabled: true,
            matchType: "CONTAINS_ANY",
            keywords: ["reelvip"],
            dmEnabled: true,
            dmTemplate: "Hi {{username}}! Here is your Reel VIP coupon!",
            publicReplyEnabled: true,
            publicReplyTemplates: ["Sent Reel VIP details to your Messenger!"],
          },
        ],
      },
      actionConfig: {
        type: "FACEBOOK_COMMENT_REPLY",
        dmEnabled: true,
        template: "Hi {{username}}! Default Page Post reply.",
        publicReplyEnabled: true,
        publicReplyTemplates: ["Replied in Messenger!"],
      },
    });
    expect(parsed.conditionConfig.postRules).toHaveLength(1);

    memStore.workflows = [
      {
        id: "wf_fb_specific_reels",
        workspaceId: "ws_roadfacing",
        platform: "FACEBOOK",
        connectedAccountId: null,
        facebookPageId: "fb_pg_roadfacing",
        name: "Roadfacing Reels & Posts Automation",
        isActive: true,
        triggerConfig: JSON.stringify(parsed.triggerConfig),
        conditionConfig: JSON.stringify(parsed.conditionConfig),
        actionConfig: JSON.stringify(parsed.actionConfig),
      },
    ];

    // Feed comment arrives carrying video_id without post_id -> parsed cleanly
    const extractedReelComment = parseFacebookWebhookEvents({
      object: "page",
      entry: [
        {
          id: PAGE_ID,
          changes: [
            {
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                comment_id: "9988776655",
                video_id: REEL_ID,
                message: "reelvip please",
                from: { id: "1234567890", name: "Reel Fan" },
              },
            },
          ],
        },
      ],
    });
    expect(extractedReelComment[0].postId).toBe(REEL_ID);

    // Comment arrives with Page-prefixed composite post_id while saved Reel rule uses bare REEL_ID -> matches custom Reel rule
    const reelExec = await executeFacebookWorkflow({
      workflowId: "wf_fb_specific_reels",
      workspaceId: "ws_roadfacing",
      mode: "MOCK",
      event: {
        eventId: "evt_reel_custom_1",
        kind: "PAGE_COMMENT_RECEIVED",
        pageId: PAGE_ID,
        senderId: "1234567890",
        senderName: "Reel Fan",
        text: "Can I get reelvip link?",
        postId: COMPOSITE_REEL_ID,
        commentId: "8877665544",
      },
    });
    expect(reelExec.status).toBe("SUCCESS");
    expect(reelExec.generatedMessage).toBe("Hi Reel Fan! Here is your Reel VIP coupon!");
    expect(reelExec.generatedPublicReply).toBe("Sent Reel VIP details to your Messenger!");

    // Comment on unselected Page post MUST be SKIPPED
    const unselectedExec = await executeFacebookWorkflow({
      workflowId: "wf_fb_specific_reels",
      workspaceId: "ws_roadfacing",
      mode: "MOCK",
      event: {
        eventId: "evt_other_post_2",
        kind: "PAGE_COMMENT_RECEIVED",
        pageId: PAGE_ID,
        senderId: "1234567890",
        senderName: "Other User",
        text: "reelvip price",
        postId: OTHER_POST_ID,
        commentId: "7766554433",
      },
    });
    expect(unselectedExec.status).toBe("SKIPPED");
  });
});
