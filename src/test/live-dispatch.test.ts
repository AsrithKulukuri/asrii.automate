import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("../lib/db", () => ({
  prisma: {
    workflow: { findUnique: vi.fn() },
    connectedAccount: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    messageLog: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    workflowExecution: { create: vi.fn() },
    auditLog: { create: vi.fn() },
  },
}));

vi.mock("../lib/auth", () => ({
  getCurrentUser: vi.fn(),
  getOrCreateDemoSession: vi.fn(),
  DEMO_WORKSPACE_ID: "ws_demo",
}));

import { prisma } from "../lib/db";
import { getCurrentUser } from "../lib/auth";
import { encryptToken } from "../lib/crypto";
import { executeWorkflow } from "../lib/engine/executor";
import { POST as testWorkflowPost } from "../app/api/workflows/test/route";
import { fetchInstagramAccounts, validateAccountPermissions } from "../lib/meta/api";
import { AccountConnectionError, connectInstagramAccountWithToken, disconnectWorkspaceAccounts } from "../lib/meta/account-service";
import { GET as getMetaAccount } from "../app/api/meta/account/route";

describe("Live Dispatch Guardrails, Permissions & Token Ownership", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("ENABLE_LIVE_META", "true");
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "usr_1",
      email: "dev@asrii.test",
      name: "Dev",
      workspaceId: "ws_1",
      workspaceName: "Test WS",
      role: "OWNER",
      isDemo: false,
    });
    vi.mocked(prisma.messageLog.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.workflowExecution.create).mockResolvedValue({ id: "exec_1" } as never);
    vi.mocked(prisma.auditLog.create).mockResolvedValue({ id: "audit_1" } as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects mock IDs (comment_demo_1001, post_demo_001) in LIVE mode without calling Meta", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const encrypted = encryptToken("IGAA_test_secret_token_value_123456");
    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_1",
      workspaceId: "ws_1",
      name: "Price Workflow",
      isActive: true,
      triggerConfig: "{}",
      conditionConfig: JSON.stringify({ matchType: "CONTAINS_ANY", keywords: ["price"] }),
      actionConfig: JSON.stringify({ type: "PRIVATE_REPLY", template: "Hey {{username}}!" }),
      connectedAccount: {
        id: "acc_1",
        igUserId: "17841400000099999",
        igUsername: "real_account",
        isActive: true,
        healthStatus: "HEALTHY",
        scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
        ...encrypted,
      },
    } as never);

    const result = await executeWorkflow({
      workflowId: "wf_1",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: {
        postId: "post_demo_001",
        commentId: "comment_demo_1001",
        username: "test_customer",
        text: "What is the price?",
        createdTime: Date.now(),
      },
    });

    expect(result.status).toBe("FAILED");
    expect(result.errorMessage).toContain("Mock or invalid Comment ID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects mock IDs in POST /api/workflows/test when mode=LIVE", async () => {
    const req = new NextRequest("https://asrii-automate.vercel.app/api/workflows/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workflowId: "wf_1",
        mode: "LIVE",
        postId: "post_demo_001",
        commentId: "comment_demo_1001",
        username: "test_customer",
        text: "What is the price?",
        confirmedLive: true,
      }),
    });

    const res = await testWorkflowPost(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("genuine numeric Meta Comment ID");
  });

  it("rejects simulated or invalid Instagram account IDs in LIVE mode", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const encrypted = encryptToken("IGAA_test_secret_token_value_123456");
    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_1",
      workspaceId: "ws_1",
      name: "Price Workflow",
      isActive: true,
      triggerConfig: "{}",
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
      actionConfig: JSON.stringify({ type: "PRIVATE_REPLY", template: "Hi!" }),
      connectedAccount: {
        id: "acc_sim",
        igUserId: "17841400012345678",
        igUsername: "asrii.official",
        isActive: true,
        healthStatus: "HEALTHY",
        ...encrypted,
      },
    } as never);
    vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue(null);

    const result = await executeWorkflow({
      workflowId: "wf_1",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: {
        postId: "17911122233344455",
        commentId: "17987654321000001",
        username: "real_customer",
        text: "price?",
        createdTime: Date.now(),
      },
    });

    expect(result.status).toBe("FAILED");
    expect(result.errorMessage).toContain("No active real Instagram Professional account");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects missing messaging permissions and expired tokens before calling Meta", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const encrypted = encryptToken("IGAA_test_secret_token_value_123456");
    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_1",
      workspaceId: "ws_1",
      name: "Price Workflow",
      isActive: true,
      triggerConfig: "{}",
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
      actionConfig: JSON.stringify({ type: "PRIVATE_REPLY", template: "Hi!" }),
      connectedAccount: {
        id: "acc_1",
        igUserId: "17841400000099999",
        igUsername: "real_account",
        isActive: true,
        healthStatus: "HEALTHY",
        scopes: "instagram_business_basic,instagram_business_manage_comments",
        ...encrypted,
      },
    } as never);

    const resMissingPerm = await executeWorkflow({
      workflowId: "wf_1",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: {
        postId: "17911122233344455",
        commentId: "17987654321000001",
        username: "real_customer",
        text: "price?",
        createdTime: Date.now(),
      },
    });

    expect(resMissingPerm.status).toBe("FAILED");
    expect(resMissingPerm.errorMessage).toContain("Missing Meta API Permissions");
    expect(fetchMock).not.toHaveBeenCalled();

    // Expired token check
    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_1",
      workspaceId: "ws_1",
      name: "Price Workflow",
      isActive: true,
      triggerConfig: "{}",
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
      actionConfig: JSON.stringify({ type: "PRIVATE_REPLY", template: "Hi!" }),
      connectedAccount: {
        id: "acc_1",
        igUserId: "17841400000099999",
        igUsername: "real_account",
        isActive: true,
        healthStatus: "HEALTHY",
        tokenExpiresAt: new Date(Date.now() - 60000),
        scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
        ...encrypted,
      },
    } as never);

    const resExpired = await executeWorkflow({
      workflowId: "wf_1",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: {
        postId: "17911122233344455",
        commentId: "17987654321000001",
        username: "real_customer",
        text: "price?",
        createdTime: Date.now(),
      },
    });

    expect(resExpired.status).toBe("FAILED");
    expect(resExpired.errorMessage).toContain("Expired");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves sanitized Meta Graph API error details without leaking tokens", async () => {
    const rawSecretToken = "IGAA_TOP_SECRET_PLAIN_TOKEN_SHOULD_NEVER_APPEAR";
    const encrypted = encryptToken(rawSecretToken);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              message: "The requested user cannot be found.",
              type: "OAuthException",
              code: 100,
              error_subcode: 2534014,
              fbtrace_id: "TRACE_123",
            },
          }),
          { status: 400 }
        )
      )
    );

    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_1",
      workspaceId: "ws_1",
      name: "Price Workflow",
      isActive: true,
      triggerConfig: "{}",
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT" }),
      actionConfig: JSON.stringify({ type: "PRIVATE_REPLY", template: "Hi!" }),
      connectedAccount: {
        id: "acc_1",
        igUserId: "17841400000099999",
        igUsername: "real_account",
        isActive: true,
        healthStatus: "HEALTHY",
        scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
        ...encrypted,
      },
    } as never);

    const result = await executeWorkflow({
      workflowId: "wf_1",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: {
        postId: "17911122233344455",
        commentId: "17987654321000001",
        username: "real_customer",
        text: "price?",
        createdTime: Date.now(),
      },
    });

    expect(result.status).toBe("FAILED");
    expect(result.responsePayload.category).toBe("INVALID_RESOURCE_OR_USER");
    expect(result.responsePayload.rawCode).toBe(100);
    expect(result.responsePayload.rawSubcode).toBe(2534014);
    expect(result.responsePayload.fbtraceId).toBe("TRACE_123");
    expect(JSON.stringify(result)).not.toContain(rawSecretToken);
  });

  it("distinguishes Facebook Page ID from linked Instagram Business Account ID", async () => {
    const fetchMock = vi
      .fn()
      // 1. /me returns a Facebook Page with linked instagram_business_account
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "111222333444", // Facebook Page ID
            name: "My FB Page",
            username: "myfbpage",
            instagram_business_account: {
              id: "17841455566677788", // True IG Business ID
              username: "my_ig_brand",
            },
          }),
          { status: 200 }
        )
      )
      // 2. /me/accounts returns page list
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const accounts = await fetchInstagramAccounts("EAA_facebook_token_123");
    expect(accounts).toHaveLength(1);
    expect(accounts[0].id).toBe("17841455566677788");
    expect(accounts[0].facebookPageId).toBe("111222333444");
    expect(accounts[0].username).toBe("my_ig_brand");
  });

  it("rejects connecting when Facebook Page ID is submitted instead of Instagram Professional ID", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "111222333444",
            name: "My FB Page",
            instagram_business_account: {
              id: "17841455566677788",
              username: "my_ig_brand",
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      connectInstagramAccountWithToken({
        workspaceId: "ws_1",
        accessToken: "EAA_facebook_token_123",
        igUserId: "111222333444",
        isDeveloperToken: true,
      })
    ).rejects.toThrow(/Facebook Page ID/i);
  });

  it("detects missing permissions via validateAccountPermissions for Instagram Login tokens", async () => {
    vi.stubEnv("META_APP_ID", "");
    vi.stubEnv("META_APP_SECRET", "");

    const fetchMock = vi
      .fn()
      // /me succeeds (basic granted)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "scoped_1", user_id: "17841455566677788", username: "brand" }),
          { status: 200 }
        )
      )
      // /me/conversations fails with Meta permission error #10
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: "(#10) Application does not have permission for this action",
              code: 10,
              type: "OAuthException",
            },
          }),
          { status: 400 }
        )
      )
      // /media succeeds
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [] }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);

    const check = await validateAccountPermissions("IGAA_test_token", "17841455566677788");
    expect(check.valid).toBe(false);
    expect(check.missingScopes).toContain("instagram_business_manage_messages");
    expect(check.error).toContain("instagram_business_manage_messages");
  });

  it("rejects mismatched username ownership during connect", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ id: "scoped_1", user_id: "17841455566677788", username: "actual_owner" }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      connectInstagramAccountWithToken({
        workspaceId: "ws_1",
        accessToken: "IGAA_test_token",
        igUsername: "different_handle",
        isDeveloperToken: true,
      })
    ).rejects.toThrow(AccountConnectionError);
  });

  it("encrypts tokens before DB storage, never leaks tokens in API responses, and invalidates on disconnect", async () => {
    vi.stubEnv("META_APP_ID", "");
    vi.stubEnv("META_APP_SECRET", "");
    const rawToken = "IGAA_REAL_LOOKING_SECRET_TOKEN_XYZ_987654";

    const fetchMock = vi
      .fn()
      // /me
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "scoped_1", user_id: "17841455566677788", username: "brand_owner" }),
          { status: 200 }
        )
      )
      // validateAccountPermissions: /me
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "scoped_1", user_id: "17841455566677788", username: "brand_owner" }),
          { status: 200 }
        )
      )
      // /me/conversations
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      // /media
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      // /subscribed_apps POST
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }))
      // /subscribed_apps DELETE on disconnect
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    vi.mocked(prisma.connectedAccount.upsert).mockImplementation((async (args: unknown) => {
      const { create } = args as { create: Record<string, unknown> };
      return {
        id: "acc_saved_1",
        ...create,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }) as never);
    vi.mocked(prisma.connectedAccount.updateMany).mockResolvedValue({ count: 0 } as never);

    const connected = await connectInstagramAccountWithToken({
      workspaceId: "ws_1",
      userId: "usr_1",
      accessToken: rawToken,
      isDeveloperToken: true,
    });

    const upsertCall = vi.mocked(prisma.connectedAccount.upsert).mock.calls[0][0] as {
      create: { encryptedAccessToken: string; iv: string; authTag: string };
    };
    expect(upsertCall.create.encryptedAccessToken).not.toContain(rawToken);
    expect(upsertCall.create.iv).toHaveLength(32);
    expect(upsertCall.create.authTag).toHaveLength(32);
    expect(JSON.stringify(connected)).not.toContain(rawToken);
    expect(connected.webhookSubscription.subscribed).toBe(true);

    // Check GET /api/meta/account omits secrets and computes missing permissions accurately
    vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue({
      id: "acc_saved_1",
      workspaceId: "ws_1",
      igUserId: "17841455566677788",
      igUsername: "brand_owner",
      igName: "Brand Owner",
      profilePictureUrl: null,
      encryptedAccessToken: upsertCall.create.encryptedAccessToken,
      iv: upsertCall.create.iv,
      authTag: upsertCall.create.authTag,
      tokenExpiresAt: null,
      scopes: "instagram_business_basic,instagram_business_manage_comments",
      isActive: true,
      healthStatus: "HEALTHY",
      isDeveloperToken: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const accRes = await getMetaAccount();
    const accText = await accRes.text();
    expect(accText).not.toContain(rawToken);
    expect(accText).not.toContain(upsertCall.create.encryptedAccessToken);
    const accJson = JSON.parse(accText);
    expect(accJson.account.missingPermissions).toEqual(["instagram_business_manage_messages"]);
    expect(accJson.account.hasRequiredPermissions).toBe(false);

    // Disconnect invalidates stored connection
    vi.mocked(prisma.connectedAccount.findMany).mockResolvedValue([
      {
        id: "acc_saved_1",
        igUserId: "17841455566677788",
        encryptedAccessToken: upsertCall.create.encryptedAccessToken,
        iv: upsertCall.create.iv,
        authTag: upsertCall.create.authTag,
      },
    ] as never);
    vi.mocked(prisma.connectedAccount.deleteMany).mockResolvedValue({ count: 1 } as never);

    const disconnectedCount = await disconnectWorkspaceAccounts({
      workspaceId: "ws_1",
      userId: "usr_1",
    });
    expect(disconnectedCount).toBe(1);
    expect(prisma.connectedAccount.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: "ws_1" },
    });
  });
});
