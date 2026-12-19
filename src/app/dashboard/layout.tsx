import { cookies } from "next/headers";
import { getCurrentUser, getOrCreateDemoSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { DashboardShell } from "@/components/layout/DashboardShell";
import {
  PlatformProvider,
  type ActivePlatform,
  type FacebookPageSummary,
  type InstagramAccountSummary,
} from "@/components/providers/PlatformProvider";
import { getMetaApiVersion } from "@/lib/meta/config";
import { getFacebookGraphApiVersion } from "@/lib/meta/facebook/config";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let user = await getCurrentUser();
  const igApiVersion = getMetaApiVersion();
  const fbApiVersion = getFacebookGraphApiVersion();

  const cookieStore = await cookies();
  const rawPlatformCookie = cookieStore.get("asrii_platform")?.value?.toUpperCase();
  const initialPlatform: ActivePlatform =
    rawPlatformCookie === "FACEBOOK" ? "FACEBOOK" : "INSTAGRAM";

  if (!user) {
    user = await getOrCreateDemoSession();
  }

  let instagramAccount: InstagramAccountSummary | null = null;
  let facebookPages: FacebookPageSummary[] = [];

  try {
    const [igAcc, fbList] = await Promise.all([
      prisma.connectedAccount.findFirst({
        where: {
          workspaceId: user.workspaceId,
          isActive: true,
          igUserId: { not: "17841400012345678" },
        },
        select: {
          igUserId: true,
          igUsername: true,
          healthStatus: true,
          isDeveloperToken: true,
        },
      }),
      prisma.facebookPage.findMany({
        where: {
          workspaceId: user.workspaceId,
          isActive: true,
        },
        orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
        select: {
          id: true,
          pageId: true,
          pageName: true,
          healthStatus: true,
          isDeveloperToken: true,
          isDefault: true,
          webhookSubscribed: true,
        },
      }),
    ]);

    instagramAccount = igAcc;
    facebookPages = fbList;
  } catch (err) {
    console.warn("[DashboardLayout] DB query notice:", (err as Error).message);
    if (user.isDemo) {
      instagramAccount = {
        igUsername: "asrii.official",
        healthStatus: "HEALTHY",
        isDeveloperToken: true,
      };
    }
  }

  return (
    <PlatformProvider
      initialPlatform={initialPlatform}
      initialInstagramAccount={instagramAccount}
      initialFacebookPages={facebookPages}
      igApiVersion={igApiVersion}
      fbApiVersion={fbApiVersion}
    >
      <DashboardShell user={user}>{children}</DashboardShell>
    </PlatformProvider>
  );
}
