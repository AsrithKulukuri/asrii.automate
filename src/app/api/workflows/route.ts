import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { WorkflowSchema } from "@/lib/workflow-schema";
import { z } from "zod";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const platformParam = searchParams.get("platform")?.toUpperCase();
  const platformFilter =
    platformParam === "INSTAGRAM" || platformParam === "FACEBOOK" ? platformParam : undefined;

  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());

    const workflows = await prisma.workflow.findMany({
      where: {
        workspaceId: user.workspaceId,
        ...(platformFilter ? { platform: platformFilter } : {}),
      },
      include: {
        connectedAccount: {
          select: {
            id: true,
            igUsername: true,
            profilePictureUrl: true,
          },
        },
        facebookPage: {
          select: {
            id: true,
            pageId: true,
            pageName: true,
            pictureUrl: true,
          },
        },
        executions: {
          take: 5,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            status: true,
            mode: true,
            durationMs: true,
            createdAt: true,
          },
        },
        _count: {
          select: { executions: true },
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    return NextResponse.json({ workflows });
  } catch (error) {
    console.warn("[GET /api/workflows] DB query failed, returning demo fallback:", (error as Error).message);
    const fallback = platformFilter
      ? FALLBACK_DEMO_WORKFLOWS.filter((w) => w.platform === platformFilter)
      : FALLBACK_DEMO_WORKFLOWS;
    return NextResponse.json({ workflows: fallback });
  }
}

const FALLBACK_DEMO_WORKFLOWS = [
  {
    id: "wf_demo_price_inquiry",
    workspaceId: "ws_demo_developer_01",
    platform: "INSTAGRAM",
    name: "Price Inquiry Auto-Reply",
    description: "Sends permitted private reply when someone asks about pricing or rates.",
    isActive: true,
    triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED", postId: null }),
    conditionConfig: JSON.stringify({
      matchType: "CONTAINS_ANY",
      keywords: ["price", "cost", "how much", "pricing", "rate"],
      excludedKeywords: ["spam", "free scam", "bot"],
      caseSensitive: false,
    }),
    actionConfig: JSON.stringify({
      type: "PRIVATE_REPLY",
      template: "Hey {{username}}! Thanks for your interest in Asrii Automate. Pricing starts at $49/mo. Check your inbox for the complete breakdown!",
    }),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    connectedAccount: {
      id: "acc_demo_01",
      igUsername: "asrii.official",
      profilePictureUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80",
    },
    executions: [
      {
        id: "exec_seed_1",
        status: "SUCCESS",
        mode: "MOCK",
        durationMs: 14,
        createdAt: new Date().toISOString(),
      },
    ],
    _count: { executions: 1 },
  },
  {
    id: "wf_demo_vip_access",
    workspaceId: "ws_demo_developer_01",
    platform: "INSTAGRAM",
    name: "VIP Early Access Invite",
    description: "Invites commenters who mention VIP or Beta into private beta access.",
    isActive: true,
    triggerConfig: JSON.stringify({ type: "COMMENT_RECEIVED", postId: null }),
    conditionConfig: JSON.stringify({
      matchType: "CONTAINS_ANY",
      keywords: ["vip", "early access", "beta", "invite"],
      excludedKeywords: ["fake"],
      caseSensitive: false,
    }),
    actionConfig: JSON.stringify({
      type: "PRIVATE_REPLY",
      template: "Hey {{username}}! We're thrilled to welcome you to the Asrii VIP beta. Your private access code has been dispatched.",
    }),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    connectedAccount: {
      id: "acc_demo_01",
      igUsername: "asrii.official",
      profilePictureUrl: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80",
    },
    executions: [
      {
        id: "exec_seed_2",
        status: "SUCCESS",
        mode: "MOCK",
        durationMs: 9,
        createdAt: new Date().toISOString(),
      },
    ],
    _count: { executions: 1 },
  },
];

export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    const parsed = WorkflowSchema.parse(body);

    let connectedAccountId: string | undefined;
    let facebookPageId: string | undefined;

    if (parsed.platform === "FACEBOOK") {
      const fbPage = parsed.facebookPageId
        ? await prisma.facebookPage.findFirst({
            where: {
              id: parsed.facebookPageId,
              workspaceId: user.workspaceId,
              isActive: true,
            },
          })
        : await prisma.facebookPage.findFirst({
            where: { workspaceId: user.workspaceId, isActive: true },
            orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
          });
      facebookPageId = fbPage?.id;
    } else {
      const connectedAccount = await prisma.connectedAccount.findFirst({
        where: { workspaceId: user.workspaceId, isActive: true, igUserId: { not: "17841400012345678" } },
        orderBy: { updatedAt: "desc" },
      });
      connectedAccountId = connectedAccount?.id;
    }

    const workflow = await prisma.workflow.create({
      data: {
        workspaceId: user.workspaceId,
        platform: parsed.platform,
        connectedAccountId,
        facebookPageId,
        name: parsed.name,
        description: parsed.description,
        isActive: parsed.isActive,
        triggerConfig: JSON.stringify(parsed.triggerConfig),
        conditionConfig: JSON.stringify(parsed.conditionConfig),
        actionConfig: JSON.stringify(parsed.actionConfig),
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: user.workspaceId,
        userId: user.id,
        action: "WORKFLOW_CREATED",
        targetType: "WORKFLOW",
        targetId: workflow.id,
        metadata: JSON.stringify({ name: workflow.name, platform: workflow.platform }),
      },
    });

    return NextResponse.json({ workflow }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message || "Validation error" }, { status: 400 });
    }
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
