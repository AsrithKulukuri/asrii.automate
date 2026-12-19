import { prisma } from "@/lib/db";
import {
  FacebookPageDiscoveryError,
  fetchFacebookPageProfile,
  getFacebookPageWebhookSubscriptions,
  subscribeFacebookPageWebhooks,
  unsubscribeFacebookPageWebhooks,
  verifyFacebookPageAccessToken,
} from "./api";
import { isValidFacebookPageId } from "./config";
import { evaluateFacebookScopes } from "./permissions";
import {
  decryptFacebookPageToken,
  encryptFacebookPageToken,
  getFacebookTokenStatus,
  inspectAndVerifyFacebookToken,
  maskFacebookPageToken,
} from "./token-service";
import type { FacebookPageInfo } from "./types";

export class FacebookConnectionError extends Error {
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "FacebookConnectionError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function sanitizeFacebookPageRecord(page: {
  id: string;
  pageId: string;
  pageName: string;
  pageCategory: string | null;
  pictureUrl: string | null;
  tokenExpiresAt: Date | null;
  scopes: string;
  isActive: boolean;
  isDefault: boolean;
  healthStatus: string;
  isDeveloperToken: boolean;
  webhookSubscribed: boolean;
  subscribedFields: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  const scopeStatus = evaluateFacebookScopes(page.scopes);
  const { tokenStatus, isExpired } = getFacebookTokenStatus(page.tokenExpiresAt);

  return {
    id: page.id,
    pageId: page.pageId,
    pageName: page.pageName,
    pageCategory: page.pageCategory,
    pictureUrl: page.pictureUrl,
    isActive: page.isActive,
    isDefault: page.isDefault,
    healthStatus: isExpired ? "EXPIRED" : page.healthStatus,
    isDeveloperToken: page.isDeveloperToken,
    tokenExpiresAt: page.tokenExpiresAt,
    tokenStatus,
    webhookSubscribed: page.webhookSubscribed,
    subscribedFields: page.subscribedFields
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    scopes: scopeStatus.scopes,
    requiredScopes: scopeStatus.requiredScopes,
    missingPermissions: scopeStatus.missingPermissions,
    missingRecommendedCommentPermissions: scopeStatus.missingRecommendedCommentPermissions,
    hasRequiredPermissions: scopeStatus.hasRequiredPermissions,
    hasCommentReplyPermission: scopeStatus.hasCommentReplyPermission,
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
  };
}

/**
 * Connects a Facebook Page via OAuth-derived User Token, direct Page Access Token,
 * or pre-discovered Page info. Enforces AES-256-GCM encryption and real Graph permission verification.
 */
export async function connectFacebookPageWithToken(params: {
  workspaceId: string;
  userId?: string;
  accessToken: string;
  requestedPageId?: string;
  requestedPageName?: string;
  isDeveloperToken: boolean;
  expiresAt?: Date | null;
  preDiscoveredPage?: FacebookPageInfo;
}) {
  const cleanToken = params.accessToken.trim();
  if (!cleanToken) {
    throw new FacebookConnectionError("Facebook Page or User access token is required.", 400);
  }

  let selectedPage: FacebookPageInfo;
  let tokenExpiresAt = params.expiresAt ?? null;

  if (params.preDiscoveredPage) {
    selectedPage = params.preDiscoveredPage;
    const expectedId = params.requestedPageId?.trim();
    if (expectedId && selectedPage.id !== expectedId) {
      throw new FacebookConnectionError(
        `Facebook Page ID mismatch: token belongs to "${selectedPage.name}" (${selectedPage.id}), not Page ID ${expectedId}.`,
        400
      );
    }
  } else {
    // Direct Page Access Token path: validate strictly via GET /me?fields=id,name (never calls /me/accounts)
    try {
      const verified = await verifyFacebookPageAccessToken(cleanToken, {
        expectedPageId: params.requestedPageId,
        expectedPageName: params.requestedPageName,
      });
      selectedPage = verified.page;
      if (verified.expiresAt && !tokenExpiresAt) {
        tokenExpiresAt = verified.expiresAt;
      }
    } catch (err) {
      if (err instanceof FacebookPageDiscoveryError) {
        throw new FacebookConnectionError(err.message, err.statusCode, err.details);
      }
      throw new FacebookConnectionError(
        err instanceof Error ? err.message : "Could not verify Facebook Page Access Token.",
        400
      );
    }
  }

  if (!isValidFacebookPageId(selectedPage.id)) {
    throw new FacebookConnectionError(
      `Invalid Facebook Page ID (${selectedPage.id}).`,
      400
    );
  }

  // Prevent accidentally saving an Instagram Account ID as a Facebook Page
  const existingIgCollision = await prisma.connectedAccount
    .findFirst({
      where: {
        workspaceId: params.workspaceId,
        igUserId: selectedPage.id,
      },
      select: { id: true, igUsername: true },
    })
    .catch(() => null);

  if (existingIgCollision) {
    throw new FacebookConnectionError(
      `Identifier conflict: ${selectedPage.id} is already registered as your Instagram Professional Account (@${existingIgCollision.igUsername}), not a Facebook Page ID.`,
      400
    );
  }

  const effectivePageToken = (selectedPage.accessToken || cleanToken).trim();
  const { permCheck } = await inspectAndVerifyFacebookToken(effectivePageToken, selectedPage.id, {
    tokenType: "PAGE",
  });

  if (!permCheck.valid) {
    throw new FacebookConnectionError(
      permCheck.error || "Connected Facebook Page token lacks required permissions.",
      400,
      {
        missingScopes: permCheck.missingScopes,
        grantedScopes: permCheck.grantedScopes,
        verifiedVia: permCheck.verifiedVia,
      }
    );
  }

  // Long-lived Page tokens typically never expire; omit expiry if tokenType is PAGE and expiry not returned
  const resolvedExpiry =
    permCheck.tokenType === "PAGE" && !permCheck.expiresAt
      ? null
      : params.expiresAt ?? permCheck.expiresAt ?? tokenExpiresAt;

  const encrypted = encryptFacebookPageToken(effectivePageToken);
  const webhookSubscription = await subscribeFacebookPageWebhooks(
    selectedPage.id,
    effectivePageToken
  );

  // Check if this is the first Page in workspace so it becomes default automatically
  const existingPagesCount = await prisma.facebookPage.count({
    where: { workspaceId: params.workspaceId, isActive: true },
  });

  const savedPage = await prisma.facebookPage.upsert({
    where: {
      workspaceId_pageId: {
        workspaceId: params.workspaceId,
        pageId: selectedPage.id,
      },
    },
    update: {
      pageName: selectedPage.name,
      pageCategory: selectedPage.category || null,
      pictureUrl: selectedPage.pictureUrl || null,
      encryptedAccessToken: encrypted.encryptedAccessToken,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      tokenExpiresAt: resolvedExpiry,
      scopes: permCheck.grantedScopes.join(","),
      isActive: true,
      isDefault: existingPagesCount === 0 ? true : undefined,
      healthStatus: "HEALTHY",
      isDeveloperToken: params.isDeveloperToken,
      webhookSubscribed: webhookSubscription.subscribed,
      subscribedFields: webhookSubscription.fields.join(","),
      updatedAt: new Date(),
    },
    create: {
      workspaceId: params.workspaceId,
      pageId: selectedPage.id,
      pageName: selectedPage.name,
      pageCategory: selectedPage.category || null,
      pictureUrl: selectedPage.pictureUrl || null,
      encryptedAccessToken: encrypted.encryptedAccessToken,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      tokenExpiresAt: resolvedExpiry,
      scopes: permCheck.grantedScopes.join(","),
      isActive: true,
      isDefault: existingPagesCount === 0,
      healthStatus: "HEALTHY",
      isDeveloperToken: params.isDeveloperToken,
      webhookSubscribed: webhookSubscription.subscribed,
      subscribedFields: webhookSubscription.fields.join(","),
    },
  });

  await prisma.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      action: "FACEBOOK_PAGE_CONNECTED",
      targetType: "FACEBOOK_PAGE",
      targetId: savedPage.id,
      metadata: JSON.stringify({
        pageId: savedPage.pageId,
        pageName: savedPage.pageName,
        isDeveloperToken: savedPage.isDeveloperToken,
        verifiedVia: permCheck.verifiedVia,
        webhookSubscribed: webhookSubscription.subscribed,
      }),
    },
  });

  return {
    page: {
      ...sanitizeFacebookPageRecord(savedPage),
      maskedToken: maskFacebookPageToken(effectivePageToken),
    },
    webhookSubscription,
    permissionValidation: {
      verifiedVia: permCheck.verifiedVia,
      missingScopes: permCheck.missingScopes,
      missingRecommendedCommentScopes: permCheck.missingRecommendedCommentScopes,
    },
  };
}

export async function getActiveFacebookPage(workspaceId: string, pageRecordId?: string) {
  if (pageRecordId) {
    return prisma.facebookPage.findFirst({
      where: {
        id: pageRecordId,
        workspaceId,
        isActive: true,
      },
    });
  }

  return prisma.facebookPage.findFirst({
    where: { workspaceId, isActive: true },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
  });
}

export async function refreshAndVerifyFacebookPage(params: {
  workspaceId: string;
  userId?: string;
  facebookPageRecordId?: string;
}) {
  const page = await getActiveFacebookPage(params.workspaceId, params.facebookPageRecordId);
  if (!page) {
    throw new FacebookConnectionError("No connected Facebook Page found.", 404);
  }

  const decrypted = decryptFacebookPageToken(page);
  const { permCheck, refreshNote } = await inspectAndVerifyFacebookToken(decrypted, page.pageId, {
    tokenType: "PAGE",
  });

  if (!permCheck.valid && (permCheck.error?.includes("expired") || permCheck.error?.includes("revoked"))) {
    const newStatus = permCheck.error.includes("expired") ? "EXPIRED" : "REVOKED";
    await prisma.facebookPage.update({
      where: { id: page.id },
      data: { healthStatus: newStatus },
    });
    throw new FacebookConnectionError(permCheck.error, 400, {
      healthStatus: newStatus,
      missingScopes: permCheck.missingScopes,
    });
  }

  const webhookSubscription = await subscribeFacebookPageWebhooks(page.pageId, decrypted);
  let liveSubscriptions: Array<{ id: string; name?: string; subscribed_fields: string[] }> = [];
  try {
    liveSubscriptions = await getFacebookPageWebhookSubscriptions(page.pageId, decrypted);
  } catch {
    // Non-fatal diagnostic lookup
  }

  // Keep stored Facebook Page name synchronized with Meta's canonical Page name
  let canonicalPageName = page.pageName;
  try {
    const profile = await fetchFacebookPageProfile(page.pageId, decrypted);
    if (profile?.id === page.pageId && profile?.name?.trim()) {
      canonicalPageName = profile.name.trim();
    }
  } catch {
    // Keep existing Page name if profile lookup is temporarily unavailable
  }

  const nextHealth = permCheck.valid ? "HEALTHY" : "WARNING";
  const nextScopes =
    permCheck.grantedScopes.length > 0 ? permCheck.grantedScopes.join(",") : page.scopes;

  const updated = await prisma.facebookPage.update({
    where: { id: page.id },
    data: {
      pageName: canonicalPageName,
      scopes: nextScopes,
      tokenExpiresAt: permCheck.expiresAt ?? page.tokenExpiresAt,
      healthStatus: nextHealth,
      webhookSubscribed: webhookSubscription.subscribed || liveSubscriptions.length > 0,
      subscribedFields: webhookSubscription.subscribed
        ? webhookSubscription.fields.join(",")
        : liveSubscriptions[0]?.subscribed_fields?.join(",") || page.subscribedFields,
    },
  });

  await prisma.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      action: "FACEBOOK_PAGE_VERIFIED",
      targetType: "FACEBOOK_PAGE",
      targetId: updated.id,
      metadata: JSON.stringify({
        pageId: updated.pageId,
        healthStatus: updated.healthStatus,
        missingScopes: permCheck.missingScopes,
        webhookSubscribed: updated.webhookSubscribed,
      }),
    },
  });

  return {
    page: sanitizeFacebookPageRecord(updated),
    refreshNote,
    webhookSubscription,
    liveSubscriptions,
  };
}

export async function setDefaultFacebookPage(workspaceId: string, pageRecordId: string) {
  const target = await prisma.facebookPage.findFirst({
    where: { id: pageRecordId, workspaceId, isActive: true },
  });
  if (!target) {
    throw new FacebookConnectionError("Facebook Page not found.", 404);
  }

  await prisma.facebookPage.updateMany({
    where: { workspaceId, id: { not: target.id } },
    data: { isDefault: false },
  });

  const updated = await prisma.facebookPage.update({
    where: { id: target.id },
    data: { isDefault: true },
  });

  return sanitizeFacebookPageRecord(updated);
}

export async function disconnectFacebookPage(params: {
  workspaceId: string;
  userId?: string;
  facebookPageRecordId?: string;
}) {
  const pages = await prisma.facebookPage.findMany({
    where: {
      workspaceId: params.workspaceId,
      ...(params.facebookPageRecordId ? { id: params.facebookPageRecordId } : {}),
    },
  });

  for (const page of pages) {
    try {
      const token = decryptFacebookPageToken(page);
      await unsubscribeFacebookPageWebhooks(page.pageId, token);
    } catch {
      // Never block disconnection on Meta API unsubscribe failure
    }
  }

  const deleted = await prisma.facebookPage.deleteMany({
    where: {
      workspaceId: params.workspaceId,
      ...(params.facebookPageRecordId ? { id: params.facebookPageRecordId } : {}),
    },
  });

  // Ensure another remaining Page becomes default if default was removed
  const remaining = await prisma.facebookPage.findFirst({
    where: { workspaceId: params.workspaceId, isActive: true },
    orderBy: { updatedAt: "desc" },
  });
  if (remaining && !remaining.isDefault) {
    await prisma.facebookPage.update({
      where: { id: remaining.id },
      data: { isDefault: true },
    });
  }

  await prisma.auditLog.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      action: "FACEBOOK_PAGE_DISCONNECTED",
      targetType: "FACEBOOK_PAGE",
      targetId: params.facebookPageRecordId || "all",
      metadata: JSON.stringify({ disconnectedCount: deleted.count }),
    },
  });

  return deleted.count;
}
