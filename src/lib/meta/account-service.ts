import { prisma } from "@/lib/db";
import { decryptToken, encryptToken, maskToken } from "@/lib/crypto";
import {
  AccountDiscoveryError,
  fetchInstagramAccounts,
  refreshLongLivedToken,
  subscribeAccountWebhooks,
  unsubscribeAccountWebhooks,
  validateAccountPermissions,
} from "./api";
import {
  SIMULATED_DEMO_IG_USER_ID,
  detectTokenProvider,
  getRequiredScopes,
  hasBasicPermission,
  hasCommentsPermission,
  hasMessagingPermission,
} from "./config";

export class AccountConnectionError extends Error {
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AccountConnectionError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function evaluateStoredAccountScopes(scopesCsv: string | null | undefined) {
  const scopes = (scopesCsv || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const isFacebookStyle = scopes.some(
    (s) => s === "pages_show_list" || s === "instagram_basic" || s === "instagram_manage_messages"
  );
  const provider = isFacebookStyle ? "facebook" : "instagram";
  const required = getRequiredScopes(provider);

  const missingPermissions: string[] = [];
  if (!hasBasicPermission(scopes)) {
    missingPermissions.push(provider === "facebook" ? "instagram_basic" : "instagram_business_basic");
  }
  if (!hasCommentsPermission(scopes)) {
    missingPermissions.push(
      provider === "facebook" ? "instagram_manage_comments" : "instagram_business_manage_comments"
    );
  }
  if (!hasMessagingPermission(scopes)) {
    missingPermissions.push(
      provider === "facebook" ? "instagram_manage_messages" : "instagram_business_manage_messages"
    );
  }
  if (provider === "facebook" && !scopes.includes("pages_show_list")) {
    missingPermissions.push("pages_show_list");
  }

  return {
    provider,
    scopes,
    requiredScopes: required,
    missingPermissions,
    hasRequiredPermissions: missingPermissions.length === 0,
  };
}

export async function connectInstagramAccountWithToken(params: {
  workspaceId: string;
  userId?: string;
  accessToken: string;
  igUserId?: string;
  igUsername?: string;
  isDeveloperToken: boolean;
  expiresAt?: Date | null;
}) {
  const cleanToken = params.accessToken.trim();
  if (!cleanToken) {
    throw new AccountConnectionError("Access token is required", 400);
  }

  const provider = detectTokenProvider(cleanToken);
  const requestedIgUserId = params.igUserId?.trim() || "";
  const requestedUsername = params.igUsername?.trim().replace(/^@/, "") || "";

  let accounts;
  try {
    accounts = await fetchInstagramAccounts(cleanToken, { provider });
  } catch (err) {
    if (err instanceof AccountDiscoveryError) {
      if (requestedIgUserId && err.facebookPageIds.includes(requestedIgUserId)) {
        throw new AccountConnectionError(
          `The provided ID (${requestedIgUserId}) is a Facebook Page ID without a linked Instagram Professional Account ID.`,
          400
        );
      }
      throw new AccountConnectionError(err.message, 400);
    }
    throw new AccountConnectionError(
      err instanceof Error
        ? err.message
        : "Instagram could not verify this token or account.",
      400
    );
  }

  let discovered = accounts[0];
  if (requestedIgUserId) {
    const pageMatch = accounts.find((a) => a.facebookPageId === requestedIgUserId);
    if (pageMatch) {
      throw new AccountConnectionError(
        `Account ID mismatch: ${requestedIgUserId} is a Facebook Page ID. Use the linked Instagram Professional Account ID (${pageMatch.id}) for @${pageMatch.username}.`,
        400
      );
    }

    const appScopedMatch = accounts.find(
      (a) => a.appScopedId === requestedIgUserId && a.id !== requestedIgUserId
    );
    if (appScopedMatch) {
      throw new AccountConnectionError(
        `Account ID mismatch: ${requestedIgUserId} is an app-scoped ID. Use the Instagram Professional Account ID (${appScopedMatch.id}) for @${appScopedMatch.username}.`,
        400
      );
    }

    const exactMatch = accounts.find((a) => a.id === requestedIgUserId);
    if (!exactMatch) {
      throw new AccountConnectionError(
        `Token ownership mismatch: token grants access to @${accounts[0]?.username} (${accounts[0]?.id}), not account ID ${requestedIgUserId}.`,
        400
      );
    }
    discovered = exactMatch;
  }

  if (
    requestedUsername &&
    discovered.username.toLowerCase() !== requestedUsername.toLowerCase()
  ) {
    throw new AccountConnectionError(
      `Account handle mismatch: token belongs to @${discovered.username}, not @${requestedUsername}.`,
      400
    );
  }

  const effectiveToken = discovered.pageAccessToken || cleanToken;
  const effectiveProvider = detectTokenProvider(effectiveToken);

  // Verify actual permissions and token validity before storing
  const permCheck = await validateAccountPermissions(effectiveToken, discovered.id, {
    provider: effectiveProvider,
  });

  if (!permCheck.valid) {
    throw new AccountConnectionError(
      permCheck.error || "Connected token lacks required Instagram permissions.",
      400,
      {
        missingScopes: permCheck.missingScopes,
        grantedScopes: permCheck.grantedScopes,
        verifiedVia: permCheck.verifiedVia,
      }
    );
  }

  const resolvedScopes = permCheck.grantedScopes.join(",");
  const tokenExpiresAt = params.expiresAt ?? permCheck.expiresAt ?? null;
  const encrypted = encryptToken(effectiveToken);

  const account = await prisma.connectedAccount.upsert({
    where: {
      workspaceId_igUserId: {
        workspaceId: params.workspaceId,
        igUserId: discovered.id,
      },
    },
    update: {
      igUsername: discovered.username,
      igName: discovered.name || discovered.username,
      profilePictureUrl: discovered.profile_picture_url,
      encryptedAccessToken: encrypted.encryptedAccessToken,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      tokenExpiresAt,
      scopes: resolvedScopes,
      isActive: true,
      healthStatus: "HEALTHY",
      isDeveloperToken: params.isDeveloperToken,
      updatedAt: new Date(),
    },
    create: {
      workspaceId: params.workspaceId,
      igUserId: discovered.id,
      igUsername: discovered.username,
      igName: discovered.name || discovered.username,
      profilePictureUrl: discovered.profile_picture_url,
      encryptedAccessToken: encrypted.encryptedAccessToken,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      tokenExpiresAt,
      scopes: resolvedScopes,
      isActive: true,
      healthStatus: "HEALTHY",
      isDeveloperToken: params.isDeveloperToken,
    },
  });

  await prisma.connectedAccount.updateMany({
    where: { workspaceId: params.workspaceId, id: { not: account.id } },
    data: { isActive: false },
  });

  const webhookSubscription = await subscribeAccountWebhooks(
    discovered.id,
    effectiveToken,
    {
      provider: effectiveProvider,
      facebookPageId: discovered.facebookPageId,
    }
  );

  await prisma.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      action: "ACCOUNT_CONNECTED",
      targetType: "ACCOUNT",
      targetId: account.id,
      metadata: JSON.stringify({
        igUsername: account.igUsername,
        igUserId: account.igUserId,
        provider: effectiveProvider,
        isDeveloperToken: account.isDeveloperToken,
        verifiedVia: permCheck.verifiedVia,
        webhookSubscribed: webhookSubscription.subscribed,
      }),
    },
  });

  const scopeStatus = evaluateStoredAccountScopes(account.scopes);

  return {
    account: {
      id: account.id,
      igUserId: account.igUserId,
      igUsername: account.igUsername,
      igName: account.igName,
      profilePictureUrl: account.profilePictureUrl,
      healthStatus: account.healthStatus,
      isDeveloperToken: account.isDeveloperToken,
      tokenExpiresAt: account.tokenExpiresAt,
      maskedToken: maskToken(effectiveToken),
      scopes: scopeStatus.scopes,
      missingPermissions: scopeStatus.missingPermissions,
      provider: scopeStatus.provider,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    },
    webhookSubscription,
    permissionValidation: {
      verifiedVia: permCheck.verifiedVia,
      missingScopes: permCheck.missingScopes,
    },
  };
}

export async function refreshAndVerifyConnectedAccount(params: {
  workspaceId: string;
  userId?: string;
  accountId?: string;
  attemptTokenRefresh?: boolean;
}) {
  const account = await prisma.connectedAccount.findFirst({
    where: {
      workspaceId: params.workspaceId,
      ...(params.accountId ? { id: params.accountId } : { isActive: true }),
      igUserId: { not: SIMULATED_DEMO_IG_USER_ID },
    },
    orderBy: { updatedAt: "desc" },
  });

  if (!account) {
    throw new AccountConnectionError("No connected Instagram account found", 404);
  }

  let decrypted = decryptToken(
    account.encryptedAccessToken,
    account.iv,
    account.authTag
  );
  const provider = detectTokenProvider(decrypted);

  // Verify token ownership and account still resolve cleanly
  let permCheck = await validateAccountPermissions(decrypted, account.igUserId, {
    provider,
  });

  if (!permCheck.valid && (permCheck.error?.includes("expired") || permCheck.error?.includes("revoked"))) {
    const newStatus = permCheck.error.includes("expired") ? "EXPIRED" : "REVOKED";
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { healthStatus: newStatus },
    });
    throw new AccountConnectionError(permCheck.error, 400, {
      healthStatus: newStatus,
      missingScopes: permCheck.missingScopes,
    });
  }

  let tokenRefreshed = false;
  let refreshNote: string | undefined;
  let nextExpiresAt = permCheck.expiresAt ?? account.tokenExpiresAt;
  let updatedEncryption: { encryptedAccessToken: string; iv: string; authTag: string } | null = null;

  if (params.attemptTokenRefresh && provider === "instagram") {
    try {
      const refreshed = await refreshLongLivedToken(decrypted, { provider });
      decrypted = refreshed.accessToken;
      nextExpiresAt = refreshed.expiresAt;
      updatedEncryption = encryptToken(decrypted);
      tokenRefreshed = true;
      permCheck = await validateAccountPermissions(decrypted, account.igUserId, {
        provider,
      });
    } catch (err) {
      // Meta rejects ig_refresh_token if the token is < 24 hours old; keep existing valid token
      refreshNote = err instanceof Error ? err.message : "Token refresh skipped";
    }
  } else if (params.attemptTokenRefresh && provider === "facebook") {
    refreshNote = "Facebook Page tokens do not refresh via ig_refresh_token; reconnect via OAuth if expired.";
  }

  const nextHealthStatus = permCheck.valid ? "HEALTHY" : "WARNING";
  const nextScopes =
    permCheck.grantedScopes.length > 0
      ? permCheck.grantedScopes.join(",")
      : account.scopes;

  const updated = await prisma.connectedAccount.update({
    where: { id: account.id },
    data: {
      ...(updatedEncryption || {}),
      tokenExpiresAt: nextExpiresAt,
      scopes: nextScopes,
      healthStatus: nextHealthStatus,
    },
  });

  const webhookSubscription = await subscribeAccountWebhooks(
    updated.igUserId,
    decrypted,
    { provider }
  );

  await prisma.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      action: "ACCOUNT_VERIFIED",
      targetType: "ACCOUNT",
      targetId: updated.id,
      metadata: JSON.stringify({
        healthStatus: updated.healthStatus,
        tokenRefreshed,
        missingScopes: permCheck.missingScopes,
        webhookSubscribed: webhookSubscription.subscribed,
      }),
    },
  });

  const scopeStatus = evaluateStoredAccountScopes(updated.scopes);

  return {
    tokenRefreshed,
    refreshNote,
    webhookSubscription,
    account: {
      id: updated.id,
      igUserId: updated.igUserId,
      igUsername: updated.igUsername,
      igName: updated.igName,
      profilePictureUrl: updated.profilePictureUrl,
      healthStatus: updated.healthStatus,
      isDeveloperToken: updated.isDeveloperToken,
      tokenExpiresAt: updated.tokenExpiresAt,
      scopes: scopeStatus.scopes,
      missingPermissions: scopeStatus.missingPermissions,
      provider: scopeStatus.provider,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    },
  };
}

export async function disconnectWorkspaceAccounts(params: {
  workspaceId: string;
  userId?: string;
  accountId?: string;
}) {
  const accounts = await prisma.connectedAccount.findMany({
    where: {
      workspaceId: params.workspaceId,
      ...(params.accountId ? { id: params.accountId } : {}),
    },
  });

  for (const acc of accounts) {
    if (acc.igUserId === SIMULATED_DEMO_IG_USER_ID) continue;
    try {
      const token = decryptToken(acc.encryptedAccessToken, acc.iv, acc.authTag);
      const provider = detectTokenProvider(token);
      await unsubscribeAccountWebhooks(acc.igUserId, token, { provider });
    } catch {
      // Never block disconnect if token cannot be decrypted or Meta unsubscribe fails
    }
  }

  const deleted = await prisma.connectedAccount.deleteMany({
    where: {
      workspaceId: params.workspaceId,
      ...(params.accountId ? { id: params.accountId } : {}),
    },
  });

  await prisma.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      action: "ACCOUNT_DISCONNECTED",
      targetType: "ACCOUNT",
      targetId: params.accountId || "all",
      metadata: JSON.stringify({ disconnectedCount: deleted.count }),
    },
  });

  return deleted.count;
}
