import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { evaluateStoredAccountScopes } from "@/lib/meta/account-service";
import {
  SIMULATED_DEMO_IG_USER_ID,
  getMetaAppId,
  getMetaAppSecret,
  getMetaApiVersion,
  getMetaLoginProvider,
  isLiveMetaEnabled,
  isWebhookVerifyTokenConfigured,
} from "@/lib/meta/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = (await getCurrentUser()) || (await getOrCreateDemoSession());

    const account = await prisma.connectedAccount.findFirst({
      where: {
        workspaceId: user.workspaceId,
        isActive: true,
        igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
      },
      orderBy: { updatedAt: "desc" },
    });

    const capabilities = {
      liveMetaEnabled: isLiveMetaEnabled(),
      oauthConfigured: Boolean(getMetaAppId() && getMetaAppSecret()),
      loginProvider: getMetaLoginProvider(),
      apiVersion: getMetaApiVersion(),
      webhookVerifyTokenConfigured: isWebhookVerifyTokenConfigured(),
    };

    if (!account) {
      return NextResponse.json({
        connected: false,
        account: null,
        capabilities,
      });
    }

    const scopeStatus = evaluateStoredAccountScopes(account.scopes);
    const now = Date.now();
    const expiresMs = account.tokenExpiresAt ? account.tokenExpiresAt.getTime() : null;
    const isExpired = expiresMs !== null && expiresMs <= now;
    const isExpiringSoon =
      expiresMs !== null && !isExpired && expiresMs - now < 7 * 24 * 60 * 60 * 1000;

    return NextResponse.json({
      connected: true,
      capabilities,
      account: {
        id: account.id,
        igUserId: account.igUserId,
        igUsername: account.igUsername,
        igName: account.igName,
        profilePictureUrl: account.profilePictureUrl,
        healthStatus: isExpired ? "EXPIRED" : account.healthStatus,
        isDeveloperToken: account.isDeveloperToken,
        tokenExpiresAt: account.tokenExpiresAt,
        tokenStatus: isExpired
          ? "EXPIRED"
          : isExpiringSoon
          ? "EXPIRING_SOON"
          : "VALID",
        scopes: scopeStatus.scopes,
        requiredScopes: scopeStatus.requiredScopes,
        missingPermissions: scopeStatus.missingPermissions,
        hasRequiredPermissions: scopeStatus.hasRequiredPermissions,
        provider: scopeStatus.provider,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
      },
    });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}
