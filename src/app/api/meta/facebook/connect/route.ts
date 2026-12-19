import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { decryptToken, encryptToken } from "@/lib/crypto";
import {
  discoverFacebookPagesFromUserToken,
  verifyFacebookPageAccessToken,
} from "@/lib/meta/facebook/api";
import {
  FacebookConnectionError,
  connectFacebookPageWithToken,
} from "@/lib/meta/facebook/account-service";
import type { FacebookPageInfo } from "@/lib/meta/facebook/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function normalizePageNameForMatch(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.(com|org|net|io|co|in|app)$/i, "")
    .replace(/[^a-z0-9]/g, "");
}

function findUniquePageByNameHint(
  pages: FacebookPageInfo[],
  nameHint?: string
): FacebookPageInfo | null {
  const trimmed = nameHint?.trim();
  if (!trimmed) return null;

  const exactMatches = pages.filter(
    (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (exactMatches.length === 1) return exactMatches[0];

  const normalizedHint = normalizePageNameForMatch(trimmed);
  if (!normalizedHint) return null;

  const normalizedMatches = pages.filter(
    (p) => normalizePageNameForMatch(p.name) === normalizedHint
  );
  return normalizedMatches.length === 1 ? normalizedMatches[0] : null;
}

/**
 * POST /api/meta/facebook/connect
 * Connects a Facebook Page via Page/User Access Token OR confirms selection
 * from a pending multi-page OAuth discovery cookie.
 * Never returns plaintext or encrypted tokens in API responses.
 */
export async function POST(request: NextRequest) {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const body = await request.json();

    // Case 1: Completing selection from encrypted pending OAuth / multi-page discovery cookie
    if (typeof body.selectedPageId === "string" && body.selectedPageId.trim() && !body.accessToken) {
      const cookieStore = await cookies();
      const rawCookie = cookieStore.get("asrii_fb_pending_pages")?.value;
      if (!rawCookie) {
        return NextResponse.json(
          { error: "Pending Facebook Page selection expired. Please authorize again." },
          { status: 400 }
        );
      }

      const cipher = JSON.parse(rawCookie) as {
        encryptedAccessToken: string;
        iv: string;
        authTag: string;
      };
      const pending = JSON.parse(
        decryptToken(cipher.encryptedAccessToken, cipher.iv, cipher.authTag)
      ) as { pages: FacebookPageInfo[] };

      const targetPage = pending.pages.find((p) => p.id === body.selectedPageId.trim());
      if (!targetPage || !targetPage.accessToken) {
        return NextResponse.json(
          { error: "Selected Facebook Page was not found in pending authorization." },
          { status: 400 }
        );
      }

      const result = await connectFacebookPageWithToken({
        workspaceId: user.workspaceId,
        userId: user.id,
        accessToken: targetPage.accessToken,
        preDiscoveredPage: targetPage,
        isDeveloperToken: false,
      });

      const response = NextResponse.json({ success: true, ...result });
      response.cookies.delete("asrii_fb_pending_pages");
      return response;
    }

    // Case 2: Token-based connect
    // Default (tokenKind !== "USER"): direct Page Access Token validation via GET /me?fields=id,name (never /me/accounts)
    // Explicit tokenKind === "USER": User Access Token multi-Page discovery via /me/accounts
    const { accessToken, pageId, pageName, tokenKind = "PAGE" } = body;
    if (!accessToken || typeof accessToken !== "string" || accessToken.trim() === "") {
      return NextResponse.json({ error: "Facebook access token is required" }, { status: 400 });
    }

    const reqId = typeof pageId === "string" && pageId.trim() ? pageId.trim() : undefined;
    const reqName = typeof pageName === "string" && pageName.trim() ? pageName.trim() : undefined;

    if (tokenKind === "USER") {
      const discovery = await discoverFacebookPagesFromUserToken(accessToken.trim());

      let matchedPage: FacebookPageInfo | undefined;
      if (reqId) {
        matchedPage = discovery.pages.find((p) => p.id === reqId);
        if (!matchedPage) {
          return NextResponse.json(
            {
              error: `Facebook Page ID mismatch: token returned ${discovery.pages
                .map((p) => `${p.name} (${p.id})`)
                .join(", ")}, not Page ID ${reqId}.`,
            },
            { status: 400 }
          );
        }
      } else if (discovery.pages.length === 1) {
        matchedPage = discovery.pages[0];
      } else {
        matchedPage = findUniquePageByNameHint(discovery.pages, reqName) ?? undefined;
      }

      if (!matchedPage) {
        const encryptedPending = encryptToken(
          JSON.stringify({ pages: discovery.pages, createdAt: Date.now() })
        );
        const res = NextResponse.json({
          requiresPageSelection: true,
          pages: discovery.pages.map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category,
            pictureUrl: p.pictureUrl,
          })),
        });
        res.cookies.set("asrii_fb_pending_pages", JSON.stringify(encryptedPending), {
          path: "/",
          httpOnly: true,
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
          maxAge: 60 * 10,
        });
        return res;
      }

      const result = await connectFacebookPageWithToken({
        workspaceId: user.workspaceId,
        userId: user.id,
        accessToken: matchedPage.accessToken || accessToken,
        preDiscoveredPage: matchedPage,
        requestedPageId: reqId,
        requestedPageName: reqName,
        expiresAt: discovery.expiresAt,
        isDeveloperToken: body.isDeveloperToken !== false,
      });

      return NextResponse.json({
        success: true,
        ...result,
      });
    }

    // Direct Page Access Token connection (never calls /me/accounts)
    const verifiedPage = await verifyFacebookPageAccessToken(accessToken, {
      expectedPageId: reqId,
      expectedPageName: reqName,
    });

    const result = await connectFacebookPageWithToken({
      workspaceId: user.workspaceId,
      userId: user.id,
      accessToken: verifiedPage.page.accessToken || accessToken,
      preDiscoveredPage: verifiedPage.page,
      requestedPageId: reqId,
      requestedPageName: reqName,
      expiresAt: verifiedPage.expiresAt,
      isDeveloperToken: body.isDeveloperToken !== false,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (error instanceof FacebookConnectionError) {
      return NextResponse.json(
        { error: error.message, ...(error.details || {}) },
        { status: error.statusCode }
      );
    }

    const msg = error instanceof Error ? error.message : "Failed to connect Facebook Page";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
