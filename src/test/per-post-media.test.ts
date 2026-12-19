import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("../lib/db", () => ({
  prisma: {
    workflow: { findUnique: vi.fn() },
    connectedAccount: { findFirst: vi.fn(), update: vi.fn() },
    messageLog: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    workflowExecution: { create: vi.fn() },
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
import {
  evaluateCommentCondition,
  resolveEffectiveAction,
  pickPublicReplyMessage,
} from "../lib/engine/matcher";
import { executeWorkflow } from "../lib/engine/executor";
import { GET as getMetaMedia } from "../app/api/meta/media/route";
import { WorkflowSchema } from "../lib/workflow-schema";

const REEL_A = "17923936227536837";
const REEL_B = "18397482196227701";
const REEL_C = "18112211534109437";

describe("Per-Post Rules, Separate DM & Comment Replies, and Media API", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("ENABLE_LIVE_META", "true");
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "usr_1",
      email: "dev@asrii.test",
      name: "Dev",
      workspaceId: "ws_1",
      workspaceName: "Studio",
      role: "OWNER",
      isDemo: false,
    });
    vi.mocked(prisma.messageLog.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.messageLog.create).mockResolvedValue({ id: "msg_1" } as never);
    vi.mocked(prisma.messageLog.update).mockResolvedValue({ id: "msg_1" } as never);
    vi.mocked(prisma.workflowExecution.create).mockResolvedValue({ id: "exec_1" } as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("matches separate keywords and resolves distinct DM & public replies per selected post/reel", () => {
    const conditionConfig = {
      matchType: "CONTAINS_ANY" as const,
      keywords: ["price"],
      excludedKeywords: ["spam"],
      caseSensitive: false,
      postIds: [REEL_A, REEL_B, REEL_C],
      postRules: [
        {
          postId: REEL_A,
          enabled: true,
          matchType: "CONTAINS_ANY" as const,
          keywords: ["kaza", "brochure"],
          excludedKeywords: [],
          caseSensitive: false,
          dmEnabled: true,
          dmTemplate: "Kaza plot brochure for {{username}}!",
          publicReplyEnabled: true,
          publicReplyTemplates: ["Sent Kaza details, @{{username}}!"],
        },
        {
          postId: REEL_B,
          enabled: true,
          matchType: "EXACT_MATCH" as const,
          keywords: ["kubera"],
          excludedKeywords: [],
          caseSensitive: false,
          dmEnabled: true,
          dmTemplate: "Kubera resale price sheet for {{username}}!",
          publicReplyEnabled: false,
        },
      ],
    };

    const actionConfig = {
      type: "PRIVATE_REPLY",
      dmEnabled: true,
      template: "Default DM for {{username}}",
      publicReplyEnabled: true,
      publicReplyTemplates: ["Default public reply"],
    };

    // Reel A matches its own keyword, rejects Reel B's keyword
    expect(evaluateCommentCondition("Send kaza brochure", REEL_A, conditionConfig).matched).toBe(true);
    expect(evaluateCommentCondition("kubera", REEL_A, conditionConfig).matched).toBe(false);
    const effA = resolveEffectiveAction(REEL_A, conditionConfig, actionConfig);
    expect(effA.dmTemplate).toBe("Kaza plot brochure for {{username}}!");
    expect(effA.publicReplyEnabled).toBe(true);
    expect(effA.publicReplyTemplates).toEqual(["Sent Kaza details, @{{username}}!"]);

    // Reel B uses EXACT_MATCH "kubera" and disables public reply
    expect(evaluateCommentCondition("kubera", REEL_B, conditionConfig).matched).toBe(true);
    expect(evaluateCommentCondition("kubera price", REEL_B, conditionConfig).matched).toBe(false);
    const effB = resolveEffectiveAction(REEL_B, conditionConfig, actionConfig);
    expect(effB.dmTemplate).toBe("Kubera resale price sheet for {{username}}!");
    expect(effB.publicReplyEnabled).toBe(false);

    // Reel C (selected in postIds without custom override) inherits shared default rule
    expect(evaluateCommentCondition("What is price?", REEL_C, conditionConfig).matched).toBe(true);
    const effC = resolveEffectiveAction(REEL_C, conditionConfig, actionConfig);
    expect(effC.dmTemplate).toBe("Default DM for {{username}}");
    expect(effC.publicReplyTemplates).toEqual(["Default public reply"]);

    // Unselected post is skipped
    const unselected = evaluateCommentCondition("price", "99999999999999999", conditionConfig);
    expect(unselected.matched).toBe(false);
  });

  it("renders public comment reply variations with {{username}}", () => {
    const reply = pickPublicReplyMessage(
      ["Check your DM, @{{username}}!"],
      undefined,
      { username: "roadfacing_fan", comment: "link" }
    );
    expect(reply).toBe("Check your DM, @roadfacing_fan!");
  });

  it("supports DM-only (publicReplyEnabled=false) and Public-Reply-only (dmEnabled=false) in LIVE execution", async () => {
    const enc = encryptToken("IGAA_test_token_123456");

    // 1. DM-only: skips sendCommentReply
    const fetchDmOnly = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ recipient_id: "u1", message_id: "m_1" }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchDmOnly);

    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_dm_only",
      workspaceId: "ws_1",
      name: "DM Only",
      isActive: true,
      triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED", postIds: [REEL_A] }),
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT", postIds: [REEL_A] }),
      actionConfig: JSON.stringify({
        type: "PRIVATE_REPLY",
        dmEnabled: true,
        template: "Private DM only for {{username}}",
        publicReplyEnabled: false,
      }),
      connectedAccount: {
        id: "acc_1",
        igUserId: "17841405620255773",
        igUsername: "roadfacing",
        isActive: true,
        healthStatus: "HEALTHY",
        scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
        ...enc,
      },
    } as never);

    const dmOnlyResult = await executeWorkflow({
      workflowId: "wf_dm_only",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: { postId: REEL_A, commentId: "17900000000000010", username: "buyer1", text: "info" },
    });

    expect(dmOnlyResult.status).toBe("SUCCESS");
    expect(fetchDmOnly).toHaveBeenCalledTimes(1);
    expect(fetchDmOnly.mock.calls[0][0]).toContain("/messages");
    expect(dmOnlyResult.responsePayload.publicReply).toEqual({ status: "DISABLED" });

    // 2. Public-Reply-only: skips /messages, calls /replies
    const fetchPublicOnly = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "pub_only_1" }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchPublicOnly);

    vi.mocked(prisma.workflow.findUnique).mockResolvedValue({
      id: "wf_pub_only",
      workspaceId: "ws_1",
      name: "Comment Only",
      isActive: true,
      triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED", postIds: [REEL_A] }),
      conditionConfig: JSON.stringify({ matchType: "ANY_COMMENT", postIds: [REEL_A] }),
      actionConfig: JSON.stringify({
        type: "PRIVATE_REPLY",
        dmEnabled: false,
        template: "",
        publicReplyEnabled: true,
        publicReplyTemplates: ["Thanks @{{username}}, check our bio link!"],
      }),
      connectedAccount: {
        id: "acc_1",
        igUserId: "17841405620255773",
        igUsername: "roadfacing",
        isActive: true,
        healthStatus: "HEALTHY",
        scopes: "instagram_business_basic,instagram_business_manage_comments,instagram_business_manage_messages",
        ...enc,
      },
    } as never);

    const pubOnlyResult = await executeWorkflow({
      workflowId: "wf_pub_only",
      workspaceId: "ws_1",
      mode: "LIVE",
      event: { postId: REEL_A, commentId: "17900000000000011", username: "buyer2", text: "hi" },
    });

    expect(pubOnlyResult.status).toBe("SUCCESS");
    expect(fetchPublicOnly).toHaveBeenCalledTimes(1);
    expect(fetchPublicOnly.mock.calls[0][0]).toContain("/17900000000000011/replies");
    expect(JSON.parse(fetchPublicOnly.mock.calls[0][1].body)).toEqual({
      message: "Thanks @buyer2, check our bio link!",
    });
  });

  it("loads Reels & Posts and comments via GET /api/meta/media without leaking tokens", async () => {
    const rawSecret = "IGAA_SECRET_SHOULD_NOT_LEAK_IN_MEDIA_API";
    const enc = encryptToken(rawSecret);

    vi.mocked(prisma.connectedAccount.findFirst).mockResolvedValue({
      id: "acc_1",
      workspaceId: "ws_1",
      igUserId: "17841405620255773",
      igUsername: "roadfacing",
      isActive: true,
      ...enc,
    } as never);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { id: REEL_A, media_type: "VIDEO", media_product_type: "REELS", caption: "Kaza plot" },
              { id: "17900000000000099", media_type: "IMAGE", media_product_type: "FEED", caption: "Photo post" },
            ],
            paging: { cursors: { after: "cursor_next" }, next: "https://graph.instagram.com/..." },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { id: "18032497664696588", text: "price", from: { id: "123", username: "asrrriiiittthh" } },
            ],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const resReels = await getMetaMedia(
      new NextRequest("https://asrii-automate.vercel.app/api/meta/media?type=REELS")
    );
    expect(resReels.status).toBe(200);
    const reelsText = await resReels.text();
    expect(reelsText).not.toContain(rawSecret);
    const reelsJson = JSON.parse(reelsText);
    expect(reelsJson.media).toHaveLength(1);
    expect(reelsJson.media[0].id).toBe(REEL_A);
    expect(reelsJson.nextCursor).toBe("cursor_next");

    const resComments = await getMetaMedia(
      new NextRequest(`https://asrii-automate.vercel.app/api/meta/media?commentsFor=${REEL_A}`)
    );
    expect(resComments.status).toBe(200);
    const commentsJson = await resComments.json();
    expect(commentsJson.comments).toEqual([
      {
        id: "18032497664696588",
        text: "price",
        username: "asrrriiiittthh",
        fromId: "123",
        timestamp: undefined,
      },
    ]);
  });

  it("validates separate DM/Comment reply requirements in WorkflowSchema", () => {
    expect(() =>
      WorkflowSchema.parse({
        name: "Invalid Both Disabled",
        triggerConfig: { type: "COMMENT_RECEIVED", postIds: [] },
        conditionConfig: { matchType: "ANY_COMMENT", keywords: [], excludedKeywords: [], caseSensitive: false },
        actionConfig: { type: "PRIVATE_REPLY", dmEnabled: false, template: "", publicReplyEnabled: false },
      })
    ).toThrow(/Enable at least Private DM Reply or Public Comment Reply/);

    const validPublicOnly = WorkflowSchema.parse({
      name: "Public Reply Only",
      triggerConfig: { type: "COMMENT_RECEIVED", postIds: [REEL_A, REEL_B] },
      conditionConfig: {
        matchType: "CONTAINS_ANY",
        keywords: ["info"],
        excludedKeywords: [],
        caseSensitive: false,
        postIds: [REEL_A, REEL_B],
        postRules: [
          {
            postId: REEL_A,
            enabled: true,
            matchType: "CONTAINS_ANY",
            keywords: ["kaza"],
            excludedKeywords: [],
            caseSensitive: false,
            dmEnabled: false,
            publicReplyEnabled: true,
            publicReplyTemplates: ["Check bio!"],
          },
        ],
      },
      actionConfig: {
        type: "PRIVATE_REPLY",
        dmEnabled: false,
        template: "",
        publicReplyEnabled: true,
        publicReplyTemplates: ["Thanks!"],
      },
    });
    expect(validPublicOnly.triggerConfig.postIds).toEqual([REEL_A, REEL_B]);
  });
});
