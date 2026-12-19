import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isVaultConfigured } from "@/lib/crypto";
import {
  getMetaApiVersion,
  getMetaAppId,
  getMetaLoginProvider,
  isAppSecretConfigured,
  isLiveMetaEnabled,
  isWebhookVerifyTokenConfigured,
} from "@/lib/meta/config";
import {
  getFacebookAppId,
  getFacebookGraphApiVersion,
  isFacebookAppSecretConfigured,
  isFacebookVerifyTokenConfigured,
  isLiveFacebookEnabled,
} from "@/lib/meta/facebook/config";

export const dynamic = "force-dynamic";

const serverStartTime = Date.now();

/**
 * GET /api/health
 * Production health and readiness monitoring endpoint.
 * Returns 200 OK if core services (database, vault) are operational.
 * Never exposes secret values.
 */
export async function GET() {
  const checks: Record<string, { status: "UP" | "DOWN" | "WARNING"; latencyMs?: number; message?: string }> = {};
  let overallHealthy = true;

  // 1. Database Health Check
  const dbStart = Date.now();
  try {
    await prisma.workspace.count();
    checks.database = {
      status: "UP",
      latencyMs: Date.now() - dbStart,
    };
  } catch (dbError) {
    overallHealthy = false;
    checks.database = {
      status: "DOWN",
      latencyMs: Date.now() - dbStart,
      message: (dbError as Error).message,
    };
  }

  // 2. Encryption Vault Check
  const vaultReady = isVaultConfigured();
  if (vaultReady) {
    checks.vault = { status: "UP" };
  } else if (process.env.NODE_ENV === "production") {
    overallHealthy = false;
    checks.vault = {
      status: "DOWN",
      message: "TOKEN_ENCRYPTION_KEY or META_APP_SECRET must be set in production",
    };
  } else {
    checks.vault = {
      status: "WARNING",
      message: "Using development fallback encryption key. Configure TOKEN_ENCRYPTION_KEY for production.",
    };
  }

  // 3. Meta API Configuration Check
  const hasMetaAppId = Boolean(getMetaAppId());
  const hasMetaSecret = isAppSecretConfigured();
  const hasVerifyToken = isWebhookVerifyTokenConfigured();

  checks.metaIntegration = {
    status: hasMetaAppId && hasMetaSecret && hasVerifyToken ? "UP" : "WARNING",
    message:
      !hasMetaAppId || !hasMetaSecret || !hasVerifyToken
        ? "Meta credentials incomplete; verify META_APP_ID, META_APP_SECRET, and META_VERIFY_TOKEN."
        : `Configured (${getMetaLoginProvider()}, ${getMetaApiVersion()}, liveDispatch=${isLiveMetaEnabled()})`,
  };

  // 4. Facebook Messenger & Page Integration Check
  const hasFbAppId = Boolean(getFacebookAppId());
  const hasFbSecret = isFacebookAppSecretConfigured();
  const hasFbVerifyToken = isFacebookVerifyTokenConfigured();

  checks.facebookIntegration = {
    status: hasFbAppId && hasFbSecret && hasFbVerifyToken ? "UP" : "WARNING",
    message:
      !hasFbAppId || !hasFbSecret || !hasFbVerifyToken
        ? "Facebook credentials incomplete; verify FACEBOOK_APP_ID/META_APP_ID, FACEBOOK_APP_SECRET/META_APP_SECRET, and FACEBOOK_VERIFY_TOKEN."
        : `Configured (facebook, ${getFacebookGraphApiVersion()}, liveDispatch=${isLiveFacebookEnabled()})`,
  };

  const statusCode = overallHealthy ? 200 : 503;

  return NextResponse.json(
    {
      status: overallHealthy ? "healthy" : "degraded",
      environment: process.env.NODE_ENV || "development",
      uptimeSeconds: Math.floor((Date.now() - serverStartTime) / 1000),
      timestamp: new Date().toISOString(),
      checks,
    },
    { status: statusCode }
  );
}
