import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";

// In-memory store backing mocked Prisma so the full pipeline
// (POST /api/webhooks/instagram -> executeWorkflow -> matcher -> Meta API -> Activity DB)
// runs end-to-end deterministically.
interface MemAccount {
  id: string;
  workspaceId: string;
  igUserId: string;
  igUsername: string;
  isActive: boolean;
  healthStatus: string;
  scopes: string;
  tokenExpiresAt: Date | null;
  encryptedAccessToken: string;
  iv: string;
  authTag: string;
}

interface MemWorkflow {
  id: string;
  workspaceId: string;
  connectedAccountId: string | null;
  name: string;
  isActive: boolean;
  triggerConfig: string;
  conditionConfig: string;
  actionConfig: string;
  connectedAccount: MemAccount | null;
}

const memStore = {
  accounts: [] as MemAccount[],
  workflows: [] as MemWorkflow[],
  webhookEvents: [] as Array<Record<string, unknown>>,
  executions: [] as Array<Record<string, unknown>>,
  messageLogs: [] as Array<Record<string, unknown>>,
};

vi.mock("../lib/db", () => ({
  prisma: {
    connectedAccount: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return (
          memStore.accounts.find((a) => {
            if (where.id && a.id !== where.id) return false;
            if (where.workspaceId && a.workspaceId !== where.workspaceId) return false;
            if (where.igUserId && typeof where.igUserId === "string" && a.igUserId !== where.igUserId) return false;
            if (
              where.igUserId &&
              typeof where.igUserId === "object" &&
              "not" in where.igUserId &&
              a.igUserId === (where.igUserId as { not: string }).not
            ) {
              return false;
            }
            if (where.isActive !== undefined && a.isActive !== where.isActive) return false;
            return true;
          }) || null
        );
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MemAccount> }) => {
        const acc = memStore.accounts.find((a) => a.id === where.id);
        if (acc) Object.assign(acc, data);
        return acc || null;
      }),
    },
    workspace: {
      findFirst: vi.fn(async () => ({ id: "ws_roadfacing" })),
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
    workflow: {
      findMany: vi.fn(async ({ where }: { where: { workspaceId: string; isActive?: boolean; OR?: Array<{ connectedAccountId: string | null }> } }) => {
        return memStore.workflows.filter((wf) => {
          if (wf.workspaceId !== where.workspaceId) return false;
          if (where.isActive !== undefined && wf.isActive !== where.isActive) return false;
          if (where.OR) {
            return where.OR.some((clause) => wf.connectedAccountId === clause.connectedAccountId);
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
            ? memStore.accounts.find((a) => a.id === wf.connectedAccountId) || null
            : null,
        };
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
          memStore.messageLogs.find(
            (m) =>
              m.workspaceId === where.workspaceId &&
              m.commentId === where.commentId &&
              m.status === where.status
          ) || null
        );
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `msg_${memStore.messageLogs.length + 1}`, sentAt: new Date(), ...data };
        memStore.messageLogs.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = memStore.messageLogs.find((m) => m.id === where.id);
        if (row) Object.assign(row, data);
        return row || null;
      }),
    },
  },
}));

import { encryptToken } from "../lib/crypto";
import { POST } from "../app/api/webhooks/instagram/route";

const APP_SECRET = "test_meta_app_secret_pipeline_001";
const VERIFY_TOKEN = "asrii_wh_verify_pipeline_001";
const ROADFACING_IG_ID = "17841405620255773";
const SECOND_IG_ID = "17841400000999888";

function signedWebhookRequest(payload: unknown): NextRequest {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const sig = crypto.createHmac("sha256", APP_SECRET).update(raw).digest("hex");
  return new NextRequest("https://asrii-automate.vercel.app/api/webhooks/instagram", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hub-signature-256": `sha256=${sig}`,
      "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
    },
    body: raw,
  });
}

function makeRoadfacingCommentPayload(text: string, commentId = "17988877766655544", accountId = ROADFACING_IG_ID) {
  return {
    object: "instagram",
    entry: [
      {
        id: accountId,
        time: Math.floor(Date.now() / 1000),
        changes: [
          {
            field: "comments",
            value: {
              id: commentId,
              text,
              from: { id: "17841411122233344", username: "curious_customer" },
              media: { id: "18397482196227701", media_product_type: "REELS" },
              created_time: Math.floor(Date.now() / 1000),
            },
          },
        ],
      },
    ],
  };
}

describe("Complete Instagram Webhook Pipeline (ROADFACING Integration)", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENABLE_LIVE_META", "true");
    vi.stubEnv("META_APP_SECRET", APP_SECRET);
    vi.stubEnv("META_VERIFY_TOKEN", VERIFY_TOKEN);
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");

    memStore.accounts = [];
    memStore.workflows = [];
    memStore.webhookEvents = [];
    memStore.executions = [];
    memStore.messageLogs = [];

    const roadfacingEnc = encryptToken("IGAA_roadfacing_valid_token_abc123");
    const secondEnc = encryptToken("IGAA_second_account_token_xyz789");

    const roadfacingAcc: MemAccount = {
      id: "acc_roadfacing",
      workspaceId: "ws_roadfacing",
      igUserId: ROADFACING_IG_ID,
      igUsername: "roadfacing",
      isActive: true,
      healthStatus: "HEALTHY",
      scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
      tokenExpiresAt: null,
      ...roadfacingEnc,
    };

    const secondAcc: MemAccount = {
      id: "acc_second",
      workspaceId: "ws_second",
      igUserId: SECOND_IG_ID,
      igUsername: "otherbrand",
      isActive: true,
      healthStatus: "HEALTHY",
      scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
      tokenExpiresAt: null,
      ...secondEnc,
    };

    memStore.accounts.push(roadfacingAcc, secondAcc);

    memStore.workflows.push(
      {
        id: "wf_roadfacing_price",
        workspaceId: "ws_roadfacing",
        connectedAccountId: null, // Unlinked workspace workflow must still resolve roadfacing
        name: "Price Inquiry Auto-Reply",
        isActive: true,
        triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED", postId: null }),
        conditionConfig: JSON.stringify({
          matchType: "CONTAINS_ANY",
          keywords: ["price", "link"],
          excludedKeywords: ["spam"],
          caseSensitive: false,
        }),
        actionConfig: JSON.stringify({
          type: "PRIVATE_REPLY",
          template: "Hey {{username}}! Here is the info you asked about.",
        }),
        connectedAccount: null,
      },
      {
        id: "wf_second_brand",
        workspaceId: "ws_second",
        connectedAccountId: "acc_second",
        name: "Other Brand Workflow",
        isActive: true,
        triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED", postId: null }),
        conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
        actionConfig: JSON.stringify({
          type: "PRIVATE_REPLY",
          template: "Other brand reply",
        }),
        connectedAccount: secondAcc,
      }
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("matches keyword, calls Meta Private Reply + Public Reply on graph.instagram.com, and records execution", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ recipient_id: "17841411122233344", message_id: "m_live_001" }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "pub_reply_001" }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(signedWebhookRequest(makeRoadfacingCommentPayload("Can you send the price?")));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      received: true,
      status: "OK",
      total: 1,
      processed: 1,
      failed: 0,
    });

    // Verify exact Meta endpoints & recipient payload
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://graph.instagram.com/v21.0/${ROADFACING_IG_ID}/messages`
    );
    const privateBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(privateBody).toEqual({
      recipient: { comment_id: "17988877766655544" },
      message: { text: "Hey curious_customer! Here is the info you asked about." },
    });
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://graph.instagram.com/v21.0/17988877766655544/replies"
    );

    // Verify execution & message log persisted and strictly isolated from ws_second
    expect(memStore.executions).toHaveLength(1);
    expect(memStore.executions[0]).toMatchObject({
      workflowId: "wf_roadfacing_price",
      status: "SUCCESS",
      mode: "LIVE",
    });
    expect(memStore.messageLogs).toHaveLength(1);
    expect(memStore.messageLogs[0].metaMessageId).toBe("m_live_001");
  });

  it("handles unmatched keywords by persisting SKIPPED execution without calling Meta", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(signedWebhookRequest(makeRoadfacingCommentPayload("Awesome video!")));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("OK");
    expect(body.processed).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(memStore.executions).toHaveLength(1);
    expect(memStore.executions[0].status).toBe("SKIPPED");
  });

  it("isolates multiple connected accounts so webhooks only run matching tenant workflows", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ recipient_id: "u2", message_id: "m_second_001" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "pub_second_001" }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(
      signedWebhookRequest(makeRoadfacingCommentPayload("Hello there", "17999988877766655", SECOND_IG_ID))
    );
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://graph.instagram.com/v21.0/${SECOND_IG_ID}/messages`
    );
    expect(memStore.executions).toHaveLength(1);
    expect(memStore.executions[0].workflowId).toBe("wf_second_brand");
  });

  it("reports unknown Instagram accounts as UNMAPPED without executing any workflow", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(
      signedWebhookRequest(makeRoadfacingCommentPayload("Price?", "17911111111111111", "99999999999999999"))
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("UNMAPPED");
    expect(body.unmapped).toBe(1);
    expect(body.processed).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(memStore.executions).toHaveLength(0);
  });

  it("enforces webhook idempotency on duplicate deliveries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ recipient_id: "u1", message_id: "m_dup_1" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "pub_dup_1" }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const payload = makeRoadfacingCommentPayload("price please", "17944455566677788");
    const first = await POST(signedWebhookRequest(payload));
    expect(first.status).toBe(200);
    expect((await first.json()).processed).toBe(1);

    const second = await POST(signedWebhookRequest(payload));
    expect(second.status).toBe(200);
    const secondJson = await second.json();
    expect(secondJson.duplicates).toBe(1);
    expect(secondJson.processed).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2); // Only the first delivery triggered Meta
  });

  it("rejects invalid JSON or malformed webhook payloads with 400", async () => {
    const badJsonRes = await POST(signedWebhookRequest("{not-json"));
    expect(badJsonRes.status).toBe(400);

    const missingEntryRes = await POST(signedWebhookRequest({ object: "instagram" }));
    expect(missingEntryRes.status).toBe(400);

    const wrongObjectRes = await POST(signedWebhookRequest({ object: "whatsapp_business_account", entry: [] }));
    expect(wrongObjectRes.status).toBe(400);
  });

  it("records FAILED execution visibly in Activity and reports failure in response when Meta API fails", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            message: "The requested user cannot be found.",
            type: "IGApiException",
            code: 100,
            error_subcode: 2534014,
            fbtrace_id: "TRACE_WEBHOOK_FAIL",
          },
        }),
        { status: 400 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await POST(
      signedWebhookRequest(makeRoadfacingCommentPayload("Send link please", "17977766655544433"))
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("FAILED");
    expect(body.failed).toBe(1);
    expect(body.failures[0].error).toContain("The requested user cannot be found.");

    // Visible in Activity (WorkflowExecution table)
    expect(memStore.executions).toHaveLength(1);
    expect(memStore.executions[0]).toMatchObject({
      workflowId: "wf_roadfacing_price",
      status: "FAILED",
      mode: "LIVE",
    });
    expect(String(memStore.executions[0].errorMessage)).toContain("The requested user cannot be found.");
  });
});
