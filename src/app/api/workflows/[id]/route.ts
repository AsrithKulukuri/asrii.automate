import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { WorkflowSchema } from "@/lib/workflow-schema";
import { z } from "zod";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());

    const workflow = await prisma.workflow.findFirst({
      where: {
        id,
        workspaceId: user.workspaceId,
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
          take: 20,
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!workflow) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    return NextResponse.json({
      workflow: {
        ...workflow,
        triggerConfig: JSON.parse(workflow.triggerConfig),
        conditionConfig: JSON.parse(workflow.conditionConfig),
        actionConfig: JSON.parse(workflow.actionConfig),
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message || "Validation error" }, { status: 400 });
    }
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    const existing = await prisma.workflow.findFirst({
      where: { id, workspaceId: user.workspaceId },
    });

    if (!existing) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    // Enforce immutable platform identity on existing workflows
    const existingPlatform = existing.platform === "FACEBOOK" ? "FACEBOOK" : "INSTAGRAM";
    if (body.platform && body.platform !== existingPlatform) {
      return NextResponse.json(
        { error: `Cannot change workflow platform from ${existingPlatform} to ${body.platform}. Create a new workflow instead.` },
        { status: 400 }
      );
    }

    // Validate full payload when editing config objects; allow partial isActive toggle updates
    let validatedData: {
      name: string;
      description: string | null | undefined;
      isActive: boolean;
      facebookPageId?: string | null;
      triggerConfig: string;
      conditionConfig: string;
      actionConfig: string;
    };

    if (body.triggerConfig || body.conditionConfig || body.actionConfig) {
      const parsed = WorkflowSchema.parse({
        platform: existingPlatform,
        facebookPageId: body.facebookPageId ?? existing.facebookPageId ?? undefined,
        name: body.name ?? existing.name,
        description: body.description ?? existing.description ?? undefined,
        isActive: body.isActive ?? existing.isActive,
        triggerConfig: body.triggerConfig ?? JSON.parse(existing.triggerConfig),
        conditionConfig: body.conditionConfig ?? JSON.parse(existing.conditionConfig),
        actionConfig: body.actionConfig ?? JSON.parse(existing.actionConfig),
      });
      validatedData = {
        name: parsed.name,
        description: parsed.description,
        isActive: parsed.isActive,
        ...(existingPlatform === "FACEBOOK" && parsed.facebookPageId !== undefined
          ? { facebookPageId: parsed.facebookPageId }
          : {}),
        triggerConfig: JSON.stringify(parsed.triggerConfig),
        conditionConfig: JSON.stringify(parsed.conditionConfig),
        actionConfig: JSON.stringify(parsed.actionConfig),
      };
    } else {
      validatedData = {
        name: body.name !== undefined ? String(body.name) : existing.name,
        description: body.description !== undefined ? body.description : existing.description,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
        triggerConfig: existing.triggerConfig,
        conditionConfig: existing.conditionConfig,
        actionConfig: existing.actionConfig,
      };
    }

    const updated = await prisma.workflow.update({
      where: { id },
      data: validatedData,
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: user.workspaceId,
        userId: user.id,
        action: "WORKFLOW_UPDATED",
        targetType: "WORKFLOW",
        targetId: id,
        metadata: JSON.stringify({ name: updated.name, isActive: updated.isActive }),
      },
    });

    return NextResponse.json({
      workflow: {
        ...updated,
        triggerConfig: JSON.parse(updated.triggerConfig),
        conditionConfig: JSON.parse(updated.conditionConfig),
        actionConfig: JSON.parse(updated.actionConfig),
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message || "Validation error" }, { status: 400 });
    }
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());

    await prisma.workflow.deleteMany({
      where: { id, workspaceId: user.workspaceId },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: user.workspaceId,
        userId: user.id,
        action: "WORKFLOW_DELETED",
        targetType: "WORKFLOW",
        targetId: id,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues[0]?.message || "Validation error" }, { status: 400 });
    }
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
