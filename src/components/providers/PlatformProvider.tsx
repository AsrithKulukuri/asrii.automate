"use client";

import React, { createContext, useCallback, useContext, useState } from "react";

export type ActivePlatform = "INSTAGRAM" | "FACEBOOK";

export interface InstagramAccountSummary {
  igUserId?: string;
  igUsername: string;
  healthStatus: string;
  isDeveloperToken: boolean;
}

export interface FacebookPageSummary {
  id: string;
  pageId: string;
  pageName: string;
  healthStatus: string;
  isDeveloperToken: boolean;
  isDefault: boolean;
  webhookSubscribed?: boolean;
}

interface PlatformContextValue {
  platform: ActivePlatform;
  setPlatform: (next: ActivePlatform) => void;
  instagramAccount: InstagramAccountSummary | null;
  setInstagramAccount: (acc: InstagramAccountSummary | null) => void;
  facebookPages: FacebookPageSummary[];
  setFacebookPages: (pages: FacebookPageSummary[]) => void;
  activeFacebookPage: FacebookPageSummary | null;
  igApiVersion: string;
  fbApiVersion: string;
  refreshPlatformConnections: () => Promise<void>;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

export function PlatformProvider({
  children,
  initialPlatform = "INSTAGRAM",
  initialInstagramAccount = null,
  initialFacebookPages = [],
  igApiVersion = "v21.0",
  fbApiVersion = "v21.0",
}: {
  children: React.ReactNode;
  initialPlatform?: ActivePlatform;
  initialInstagramAccount?: InstagramAccountSummary | null;
  initialFacebookPages?: FacebookPageSummary[];
  igApiVersion?: string;
  fbApiVersion?: string;
}) {
  const [platform, setPlatformState] = useState<ActivePlatform>(initialPlatform);
  const [instagramAccount, setInstagramAccount] = useState<InstagramAccountSummary | null>(
    initialInstagramAccount
  );
  const [facebookPages, setFacebookPages] = useState<FacebookPageSummary[]>(initialFacebookPages);

  const setPlatform = useCallback((next: ActivePlatform) => {
    setPlatformState(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("asrii_active_platform", next);
      } catch {
        // Ignore storage restrictions
      }
      document.cookie = `asrii_platform=${next}; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`;
    }
  }, []);

  const refreshPlatformConnections = useCallback(async () => {
    try {
      const [igRes, fbRes] = await Promise.all([
        fetch("/api/meta/account"),
        fetch("/api/meta/facebook/pages"),
      ]);
      if (igRes.ok) {
        const igData = await igRes.json();
        setInstagramAccount(
          igData.connected && igData.account
            ? {
                igUserId: igData.account.igUserId,
                igUsername: igData.account.igUsername,
                healthStatus: igData.account.healthStatus,
                isDeveloperToken: igData.account.isDeveloperToken,
              }
            : null
        );
      }
      if (fbRes.ok) {
        const fbData = await fbRes.json();
        setFacebookPages(Array.isArray(fbData.pages) ? fbData.pages : []);
      }
    } catch {
      // Silent refresh error
    }
  }, []);

  const activeFacebookPage =
    facebookPages.find((p) => p.isDefault) || facebookPages[0] || null;

  return (
    <PlatformContext.Provider
      value={{
        platform,
        setPlatform,
        instagramAccount,
        setInstagramAccount,
        facebookPages,
        setFacebookPages,
        activeFacebookPage,
        igApiVersion,
        fbApiVersion,
        refreshPlatformConnections,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
}

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error("usePlatform must be used within a PlatformProvider");
  }
  return ctx;
}
