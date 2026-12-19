import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { decryptToken } from "@/lib/crypto";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  getFacebookAppId,
  getFacebookAppSecret,
  getFacebookGraphApiVersion,
  getFacebookRedirectUri,
  isFacebookAppSecretConfigured,
  isFacebookVerifyTokenConfigured,
  isLiveFacebookEnabled,
} from "@/lib/meta/facebook/config";
import { FACEBOOK_PERMISSION_CATALOG } from "@/lib/meta/facebook/permissions";
import {
  FacebookConnectionError,
  sanitizeFacebookPageRecord,
  setDefaultFacebookPage,
} from "@/lib/meta/facebook/account-service";
import type { FacebookPageInfo } from "@/lib/meta/facebook/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/facebook/pages
 * Lists all connected Facebook Pages for the current workspace (no tokens exposed).
 */
export async function GET(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const origin = request.nextUrl?.origin;

    const pages = await prisma.facebookPage.findMany({
      where: {
        workspaceId: user.workspaceId,
        isActive: true,
      },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });

    // Check if there is an encrypted pending Page selection from multi-page OAuth
    let pendingPages: Array<{ id: string; name: string; category?: string; pictureUrl?: string }> = [];
    try {
      const cookieStore = await cookies();
      const rawPending = cookieStore.get("asrii_fb_pending_pages")?.value;
      if (rawPending) {
        const cipher = JSON.parse(rawPending) as {
          encryptedAccessToken: string;
          iv: string;
          authTag: string;
        };
        const pendingData = JSON.parse(
          decryptToken(cipher.encryptedAccessToken, cipher.iv, cipher.authTag)
        ) as { pages?: FacebookPageInfo[] };
        pendingPages = (pendingData.pages || []).map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          pictureUrl: p.pictureUrl,
        }));
      }
    } catch {
      pendingPages = [];
    }

    const sanitizedPages = pages.map(sanitizeFacebookPageRecord);
    const activePage = sanitizedPages.find((p) => p.isDefault) || sanitizedPages[0] || null;

    return NextResponse.json({
      connected: sanitizedPages.length > 0,
      pages: sanitizedPages,
      activePage,
      pendingPages,
      permissionCatalog: FACEBOOK_PERMISSION_CATALOG,
      capabilities: {
        liveFacebookEnabled: isLiveFacebookEnabled(),
        oauthConfigured: Boolean(getFacebookAppId() && getFacebookAppSecret()),
        apiVersion: getFacebookGraphApiVersion(),
        webhookVerifyTokenConfigured: isFacebookVerifyTokenConfigured(),
        appSecretConfigured: isFacebookAppSecretConfigured(),
        redirectUri: getFacebookRedirectUri(origin),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Failed to list Facebook Pages" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/meta/facebook/pages
 * Sets the active/default Facebook Page for the workspace when multiple Pages are connected.
 */
export async function PATCH(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    if (!body?.facebookPageId || typeof body.facebookPageId !== "string") {
      return NextResponse.json({ error: "facebookPageId is required" }, { status: 400 });
    }

    const updated = await setDefaultFacebookPage(user.workspaceId, body.facebookPageId);
    return NextResponse.json({ success: true, page: updated });
  } catch (error) {
    if (error instanceof FacebookConnectionError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json(
      { error: (error as Error).message || "Failed to update default Facebook Page" },
      { status: 500 }
    );
  }
}
