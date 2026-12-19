import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  fetchFacebookConversations,
  fetchFacebookPageMedia,
  fetchFacebookPostComments,
} from "@/lib/meta/facebook/api";
import { getActiveFacebookPage } from "@/lib/meta/facebook/account-service";
import { isValidFacebookResourceId } from "@/lib/meta/facebook/config";
import { decryptFacebookPageToken } from "@/lib/meta/facebook/token-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/meta/facebook/media
 * Fetches real Facebook Page Posts, Post Comments (?commentsFor=<postId>),
 * or Messenger Conversations (?conversations=1) without ever exposing tokens.
 */
export async function GET(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const searchParams =
      request.nextUrl?.searchParams ?? new URL(request.url, "http://localhost").searchParams;

    const facebookPageRecordId = searchParams.get("facebookPageId")?.trim() || undefined;
    const page = await getActiveFacebookPage(user.workspaceId, facebookPageRecordId);

    if (!page) {
      return NextResponse.json({
        connected: false,
        page: null,
        posts: [],
        conversations: [],
        nextCursor: null,
        message: "Connect a Facebook Page to browse Page Posts & Messenger conversations.",
      });
    }

    const token = decryptFacebookPageToken(page);

    const commentsFor = searchParams.get("commentsFor")?.trim();
    if (commentsFor) {
      if (!isValidFacebookResourceId(commentsFor)) {
        return NextResponse.json({ error: "Invalid Facebook Post ID" }, { status: 400 });
      }
      const comments = await fetchFacebookPostComments(commentsFor, token, { limit: 20 });
      return NextResponse.json({
        connected: true,
        postId: commentsFor,
        comments,
      });
    }

    if (searchParams.get("conversations") === "1") {
      const conversations = await fetchFacebookConversations(page.pageId, token, { limit: 15 });
      return NextResponse.json({
        connected: true,
        page: { id: page.id, pageId: page.pageId, pageName: page.pageName },
        conversations,
      });
    }

    const after = searchParams.get("after")?.trim() || undefined;
    const limitParam = parseInt(searchParams.get("limit") || "24", 10);
    const limit = Number.isFinite(limitParam) ? limitParam : 24;
    const includeReels = searchParams.get("includeReels") !== "0";

    const { posts, nextCursor } = await fetchFacebookPageMedia(page.pageId, token, {
      after,
      limit,
      includeReels,
    });

    const reelsCount = posts.filter((p) => p.mediaProductType === "REELS").length;

    return NextResponse.json({
      connected: true,
      page: {
        id: page.id,
        pageId: page.pageId,
        pageName: page.pageName,
      },
      posts,
      media: posts,
      counts: {
        all: posts.length,
        reels: reelsCount,
        posts: posts.length - reelsCount,
      },
      nextCursor,
      hasMore: Boolean(nextCursor),
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message || "Failed to fetch Facebook Page content" },
      { status: 500 }
    );
  }
}
