import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { decryptToken } from "@/lib/crypto";
import { fetchInstagramMedia, fetchMediaComments } from "@/lib/meta/api";
import { SIMULATED_DEMO_IG_USER_ID, isValidMetaResourceId } from "@/lib/meta/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/media
 * Loads real Posts & Reels (or comments for a specific media item)
 * using the connected Instagram Professional account's encrypted token.
 * Never exposes access tokens to the client.
 */
export async function GET(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const searchParams =
      request.nextUrl?.searchParams ??
      new URL(request.url, "http://localhost").searchParams;

    const account = await prisma.connectedAccount.findFirst({
      where: {
        workspaceId: user.workspaceId,
        isActive: true,
        igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
      },
      orderBy: { updatedAt: "desc" },
    });

    if (!account) {
      return NextResponse.json({
        connected: false,
        account: null,
        media: [],
        nextCursor: null,
        message: "Connect a real Instagram Professional account to browse Posts & Reels.",
      });
    }

    const token = decryptToken(account.encryptedAccessToken, account.iv, account.authTag);

    const commentsFor = searchParams.get("commentsFor")?.trim();
    if (commentsFor) {
      if (!isValidMetaResourceId(commentsFor)) {
        return NextResponse.json({ error: "Invalid Media ID" }, { status: 400 });
      }
      const comments = await fetchMediaComments(commentsFor, token, { limit: 20 });
      return NextResponse.json({
        connected: true,
        mediaId: commentsFor,
        comments,
      });
    }

    const after = searchParams.get("after")?.trim() || undefined;
    const typeFilter = (searchParams.get("type") || "ALL").toUpperCase();
    const limitParam = parseInt(searchParams.get("limit") || "24", 10);
    const limit = Number.isFinite(limitParam) ? limitParam : 24;

    const { media: rawMedia, nextCursor } = await fetchInstagramMedia(
      account.igUserId,
      token,
      { after, limit }
    );

    const media = rawMedia.filter((item) => {
      if (typeFilter === "REELS") {
        return item.media_product_type === "REELS";
      }
      if (typeFilter === "POSTS") {
        return item.media_product_type !== "REELS";
      }
      return true;
    });

    return NextResponse.json({
      connected: true,
      account: {
        id: account.id,
        igUserId: account.igUserId,
        igUsername: account.igUsername,
      },
      media,
      nextCursor,
      hasMore: Boolean(nextCursor),
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Failed to fetch Instagram media" },
      { status: 500 }
    );
  }
}
