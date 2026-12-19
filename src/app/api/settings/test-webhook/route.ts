import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import {
  SEED_WEBHOOK_EVENT_ID,
  SIMULATED_DEMO_IG_USER_ID,
  getAppBaseUrl,
  getMetaApiVersion,
  getMetaLoginProvider,
  getWebhookVerifyToken,
  isAppSecretConfigured,
  isLiveMetaEnabled,
  isWebhookVerifyTokenConfigured,
} from "@/lib/meta/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function resolveRequestOrigin(request: NextRequest): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  const host = request.headers.get("host");
  if (host) {
    const proto = host.includes("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
    return `${proto}://${host}`;
  }
  return request.nextUrl?.origin || getAppBaseUrl();
}

/**
 * GET /api/settings/test-webhook
 * Returns non-secret webhook readiness & ingestion status.
 * Never exposes META_VERIFY_TOKEN or META_APP_SECRET.
 */
export async function GET(request: NextRequest) {
  const verifyTokenConfigured = isWebhookVerifyTokenConfigured();
  const appSecretConfigured = isAppSecretConfigured();
  const liveMetaEnabled = isLiveMetaEnabled();
  const origin = resolveRequestOrigin(request);

  let realWebhookEventsCount = 0;
  let lastWebhookReceivedAt: string | null = null;
  let connectedAccountCount = 0;

  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());
    const [count, latestEvent, accCount] = await Promise.all([
      prisma.webhookEvent.count({
        where: {
          workspaceId: user.workspaceId,
          eventId: { not: SEED_WEBHOOK_EVENT_ID },
        },
      }),
      prisma.webhookEvent.findFirst({
        where: {
          workspaceId: user.workspaceId,
          eventId: { not: SEED_WEBHOOK_EVENT_ID },
        },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
      prisma.connectedAccount.count({
        where: {
          workspaceId: user.workspaceId,
          isActive: true,
          igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
        },
      }),
    ]);
    realWebhookEventsCount = count;
    lastWebhookReceivedAt = latestEvent?.createdAt?.toISOString() || null;
    connectedAccountCount = accCount;
  } catch {
    // DB unreachable fallback
  }

  const subscriptionStatus = !verifyTokenConfigured || !appSecretConfigured
    ? "INCOMPLETE_CONFIG"
    : realWebhookEventsCount > 0
    ? "ACTIVE_RECEIVING"
    : "CONFIGURED_AWAITING_EVENTS";

  return NextResponse.json({
    callbackUrl: `${origin}/api/webhooks/instagram`,
    verifyTokenConfigured,
    appSecretConfigured,
    liveMetaEnabled,
    loginProvider: getMetaLoginProvider(),
    apiVersion: getMetaApiVersion(),
    realWebhookEventsCount,
    lastWebhookReceivedAt,
    connectedAccountCount,
    subscriptionStatus,
  });
}

/**
 * POST /api/settings/test-webhook
 * Executes an actual HTTP GET handshake against the deployed /api/webhooks/instagram endpoint
 * to verify Meta's dotted query parameter handling and challenge response end-to-end.
 * Never returns the verification secret in the response.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const suppliedToken =
    typeof body.verifyToken === "string" && body.verifyToken.trim().length > 0
      ? body.verifyToken.trim()
      : null;

  const serverToken = getWebhookVerifyToken();
  const tokenToTest = suppliedToken || serverToken;

  if (!tokenToTest) {
    return NextResponse.json(
      {
        success: false,
        verifiedAt: new Date().toISOString(),
        status: "VERIFICATION_FAILED",
        endpoint: "/api/webhooks/instagram",
        error:
          "META_VERIFY_TOKEN is not configured on the server. Set META_VERIFY_TOKEN in your environment variables or enter a token to test.",
      },
      { status: 400 }
    );
  }

  const origin = resolveRequestOrigin(request);
  const testChallenge = "challenge_ping_" + crypto.randomBytes(6).toString("hex");
  const targetUrl = new URL("/api/webhooks/instagram", origin);
  targetUrl.searchParams.set("hub.mode", "subscribe");
  targetUrl.searchParams.set("hub.verify_token", tokenToTest);
  targetUrl.searchParams.set("hub.challenge", testChallenge);

  try {
    const response = await fetch(targetUrl.toString(), {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "text/plain" },
    });

    const responseText = await response.text();
    const contentType = response.headers.get("content-type") || "";
    const exactChallengeMatch = response.status === 200 && responseText === testChallenge;

    return NextResponse.json({
      success: exactChallengeMatch,
      verifiedAt: new Date().toISOString(),
      httpStatus: response.status,
      contentType,
      exactChallengeMatch,
      challengeReceived: exactChallengeMatch ? responseText : undefined,
      status: exactChallengeMatch ? "ENDPOINT_HANDSHAKE_OK" : "VERIFICATION_FAILED",
      endpoint: "/api/webhooks/instagram",
      testedOrigin: origin,
      usedSuppliedToken: Boolean(suppliedToken),
      error: exactChallengeMatch
        ? undefined
        : `Endpoint returned HTTP ${response.status}. Ensure META_VERIFY_TOKEN on the deployed server matches the Verify Token in Meta Developer Portal.`,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        verifiedAt: new Date().toISOString(),
        status: "VERIFICATION_FAILED",
        endpoint: "/api/webhooks/instagram",
        testedOrigin: origin,
        error: `HTTP request to ${origin}/api/webhooks/instagram failed: ${(err as Error).message}`,
      },
      { status: 502 }
    );
  }
}
