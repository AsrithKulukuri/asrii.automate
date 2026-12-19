"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  LayoutDashboard,
  GitBranch,
  FlaskConical,
  Activity,
  Settings,
  Menu,
  X,
  LogOut,
  ExternalLink,
  ChevronRight,
  ShieldCheck,
  Zap,
  MessageSquare,
  MessagesSquare,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { InstagramIcon } from "@/components/icons/InstagramIcon";
import { FacebookIcon } from "@/components/icons/FacebookIcon";
import { usePlatform } from "@/components/providers/PlatformProvider";

interface DashboardShellProps {
  children: React.ReactNode;
  user: {
    name: string;
    email: string;
    workspaceName: string;
    isDemo: boolean;
  };
}

function DashboardShellInner({ children, user }: DashboardShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const {
    platform,
    setPlatform,
    instagramAccount,
    activeFacebookPage,
    igApiVersion,
    fbApiVersion,
  } = usePlatform();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/auth");
      router.refresh();
    } catch {
      setIsLoggingOut(false);
    }
  };

  const currentFocus = searchParams.get("focus") || "";
  const currentConnectPlatform = searchParams.get("platform")?.toLowerCase() || "";

  const platformNavItems =
    platform === "FACEBOOK"
      ? [
          { label: "Workflows", href: "/dashboard/workflows", icon: GitBranch, focusKey: "" },
          {
            label: "Comment Automation",
            href: "/dashboard/workflows?focus=comment",
            icon: MessageSquare,
            focusKey: "comment",
          },
          {
            label: "Messenger Automation",
            href: "/dashboard/workflows?focus=messenger",
            icon: MessagesSquare,
            focusKey: "messenger",
          },
          { label: "Activity Logs", href: "/dashboard/activity", icon: Activity, focusKey: null },
          { label: "Page Settings", href: "/dashboard/settings", icon: Settings, focusKey: null },
        ]
      : [
          { label: "Workflows", href: "/dashboard/workflows", icon: GitBranch, focusKey: "" },
          {
            label: "Comment Automation",
            href: "/dashboard/workflows?focus=comment",
            icon: MessageSquare,
            focusKey: "comment",
          },
          {
            label: "DM Automation",
            href: "/dashboard/workflows?focus=dm",
            icon: MessagesSquare,
            focusKey: "dm",
          },
          { label: "Activity Logs", href: "/dashboard/activity", icon: Activity, focusKey: null },
          { label: "Account Settings", href: "/dashboard/settings", icon: Settings, focusKey: null },
        ];

  const isFacebook = platform === "FACEBOOK";
  const activeApiVersion = isFacebook ? fbApiVersion : igApiVersion;

  return (
    <div className="min-h-screen flex bg-[#0A0A0A] text-[#F5F5F5]">
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#0F0F0F] border-r border-[#1F1F1F] flex flex-col transition-transform duration-200 ease-in-out md:static md:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Brand Header */}
        <div className="h-14 px-5 flex items-center justify-between border-b border-[#1F1F1F]">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#F5F5F5] flex items-center justify-center text-[#0A0A0A] font-bold text-sm shadow-xs">
              A
            </div>
            <div className="flex flex-col">
              <span className="font-semibold text-sm tracking-tight text-[#F5F5F5]">
                Asrii Automate
              </span>
              <span className="text-[10px] text-[#737373] tracking-widest uppercase font-mono">
                Official Meta API
              </span>
            </div>
          </Link>
          <button
            onClick={() => setMobileOpen(false)}
            className="md:hidden p-1 text-[#A3A3A3] hover:text-[#F5F5F5]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Workspace Selector */}
        <div className="px-3 py-3 border-b border-[#1A1A1A]">
          <div className="px-3 py-2 rounded-lg bg-[#141414] border border-[#222222] flex items-center justify-between">
            <div className="truncate">
              <div className="text-[11px] uppercase tracking-wider text-[#737373] font-mono">
                Workspace
              </div>
              <div className="text-xs font-medium text-[#F5F5F5] truncate">
                {user.workspaceName}
              </div>
            </div>
            {user.isDemo && (
              <Badge variant="mock" size="sm">
                DEV
              </Badge>
            )}
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-3 space-y-5 overflow-y-auto">
          {/* Core Workspace Overview & Playground */}
          <div className="space-y-1">
            <Link
              href="/dashboard"
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                pathname === "/dashboard"
                  ? "bg-[#1E1E1E] text-[#F5F5F5] border border-[#2E2E2E]"
                  : "text-[#A3A3A3] hover:text-[#F5F5F5] hover:bg-[#141414]"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <LayoutDashboard className="w-4 h-4 text-current" />
                <span>Overview</span>
              </div>
              {pathname === "/dashboard" && (
                <div className="w-1.5 h-1.5 rounded-full bg-[#F5F5F5]" />
              )}
            </Link>

            <Link
              href="/dashboard/playground"
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                pathname.startsWith("/dashboard/playground")
                  ? "bg-[#1E1E1E] text-[#F5F5F5] border border-[#2E2E2E]"
                  : "text-[#A3A3A3] hover:text-[#F5F5F5] hover:bg-[#141414]"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <FlaskConical className="w-4 h-4 text-current" />
                <span>Test Playground</span>
              </div>
              {pathname.startsWith("/dashboard/playground") && (
                <div className="w-1.5 h-1.5 rounded-full bg-[#F5F5F5]" />
              )}
            </Link>
          </div>

          {/* Active Platform Section (Independent IG or FB view) */}
          <div className="space-y-1">
            <div className="px-3 pb-1 flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#737373] flex items-center gap-1.5">
                {isFacebook ? (
                  <FacebookIcon className="w-3 h-3 text-[#60A5FA]" />
                ) : (
                  <InstagramIcon className="w-3 h-3 text-[#F472B6]" />
                )}
                {isFacebook ? "Facebook Automation" : "Instagram Automation"}
              </span>
            </div>

            {platformNavItems.map((item) => {
              const Icon = item.icon;
              const basePath = item.href.split("?")[0];
              const isWorkflowRoute = basePath === "/dashboard/workflows";
              const isActive = isWorkflowRoute
                ? pathname.startsWith("/dashboard/workflows") &&
                  (item.focusKey === currentFocus ||
                    (!item.focusKey && pathname !== "/dashboard/workflows"))
                : pathname.startsWith(basePath);

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-[#1E1E1E] text-[#F5F5F5] border border-[#2E2E2E]"
                      : "text-[#A3A3A3] hover:text-[#F5F5F5] hover:bg-[#141414]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-current" />
                    <span>{item.label}</span>
                  </div>
                  {isActive && (
                    <div
                      className={`w-1.5 h-1.5 rounded-full ${
                        isFacebook ? "bg-[#60A5FA]" : "bg-[#F472B6]"
                      }`}
                    />
                  )}
                </Link>
              );
            })}
          </div>

          {/* Independent Integrations Section */}
          <div className="space-y-1">
            <div className="px-3 pb-1">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#737373]">
                Integrations
              </span>
            </div>

            <Link
              href="/dashboard/connect?platform=instagram"
              onClick={() => {
                setPlatform("INSTAGRAM");
                setMobileOpen(false);
              }}
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                pathname.startsWith("/dashboard/connect") &&
                (currentConnectPlatform === "instagram" ||
                  (!currentConnectPlatform && !isFacebook))
                  ? "bg-[#1E1E1E] text-[#F5F5F5] border border-[#2E2E2E]"
                  : "text-[#A3A3A3] hover:text-[#F5F5F5] hover:bg-[#141414]"
              }`}
            >
              <div className="flex items-center gap-2.5 truncate">
                <InstagramIcon className="w-4 h-4 text-[#F472B6] shrink-0" />
                <span className="truncate">Instagram Accounts</span>
              </div>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  instagramAccount?.healthStatus === "HEALTHY"
                    ? "bg-[#34D399]"
                    : "bg-[#525252]"
                }`}
              />
            </Link>

            <Link
              href="/dashboard/connect?platform=facebook"
              onClick={() => {
                setPlatform("FACEBOOK");
                setMobileOpen(false);
              }}
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                pathname.startsWith("/dashboard/connect") &&
                (currentConnectPlatform === "facebook" ||
                  (!currentConnectPlatform && isFacebook))
                  ? "bg-[#1E1E1E] text-[#F5F5F5] border border-[#2E2E2E]"
                  : "text-[#A3A3A3] hover:text-[#F5F5F5] hover:bg-[#141414]"
              }`}
            >
              <div className="flex items-center gap-2.5 truncate">
                <FacebookIcon className="w-4 h-4 text-[#60A5FA] shrink-0" />
                <span className="truncate">Facebook Pages</span>
              </div>
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  activeFacebookPage?.healthStatus === "HEALTHY"
                    ? "bg-[#34D399]"
                    : "bg-[#525252]"
                }`}
              />
            </Link>
          </div>
        </nav>

        {/* Active Platform Connection Mini-Card */}
        <div className="p-3 border-t border-[#1A1A1A]">
          {isFacebook ? (
            activeFacebookPage ? (
              <div className="p-2.5 rounded-lg bg-[#141414] border border-[#222222]">
                <div className="flex items-center justify-between mb-1.5 gap-2">
                  <div className="flex items-center gap-1.5 truncate">
                    <FacebookIcon className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
                    <span className="text-xs font-medium text-[#F5F5F5] truncate">
                      {activeFacebookPage.pageName}
                    </span>
                  </div>
                  <Badge
                    variant={
                      activeFacebookPage.healthStatus === "HEALTHY" ? "success" : "warning"
                    }
                    size="sm"
                  >
                    {activeFacebookPage.healthStatus === "HEALTHY" ? "Active" : "Check"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#737373]">
                  <span className="font-mono truncate">ID {activeFacebookPage.pageId}</span>
                  <Link
                    href="/dashboard/connect?platform=facebook"
                    className="text-[#A3A3A3] hover:text-[#F5F5F5] flex items-center gap-0.5 shrink-0"
                  >
                    Manage <ChevronRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            ) : (
              <Link
                href="/dashboard/connect?platform=facebook"
                className="block p-2.5 rounded-lg bg-[#0F172A]/50 border border-[#1E3A8A]/60 text-[#93C5FD] hover:bg-[#172554]/50 transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-medium mb-1">
                  <FacebookIcon className="w-3.5 h-3.5" />
                  <span>Connect Facebook Page</span>
                </div>
                <p className="text-[11px] text-[#60A5FA]/80 leading-tight">
                  Connect roadfacing.com to activate Messenger &amp; Page comment bots.
                </p>
              </Link>
            )
          ) : instagramAccount ? (
            <div className="p-2.5 rounded-lg bg-[#141414] border border-[#222222]">
              <div className="flex items-center justify-between mb-1.5 gap-2">
                <div className="flex items-center gap-1.5 truncate">
                  <InstagramIcon className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
                  <span className="text-xs font-medium text-[#F5F5F5] truncate">
                    @{instagramAccount.igUsername}
                  </span>
                </div>
                <Badge
                  variant={instagramAccount.healthStatus === "HEALTHY" ? "success" : "warning"}
                  size="sm"
                >
                  {instagramAccount.healthStatus === "HEALTHY" ? "Active" : "Check"}
                </Badge>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#737373]">
                <span>Official {igApiVersion}</span>
                <Link
                  href="/dashboard/connect?platform=instagram"
                  className="text-[#A3A3A3] hover:text-[#F5F5F5] flex items-center gap-0.5"
                >
                  Manage <ChevronRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          ) : (
            <Link
              href="/dashboard/connect?platform=instagram"
              className="block p-2.5 rounded-lg bg-[#171410] border border-[#3A2B15] text-[#F59E0B] hover:bg-[#201A12] transition-colors"
            >
              <div className="flex items-center gap-2 text-xs font-medium mb-1">
                <InstagramIcon className="w-3.5 h-3.5" />
                <span>Connect Instagram</span>
              </div>
              <p className="text-[11px] text-[#D97706] leading-tight">
                Connect official Professional account to activate workflows.
              </p>
            </Link>
          )}
        </div>

        {/* User Session Footer */}
        <div className="h-14 px-4 border-t border-[#1F1F1F] flex items-center justify-between bg-[#0C0C0C]">
          <div className="flex items-center gap-2 truncate">
            <div className="w-7 h-7 rounded-full bg-[#222222] border border-[#333333] flex items-center justify-center text-xs font-medium text-[#F5F5F5] uppercase">
              {user.name.charAt(0)}
            </div>
            <div className="truncate">
              <div className="text-xs font-medium text-[#F5F5F5] truncate leading-tight">
                {user.name}
              </div>
              <div className="text-[10px] text-[#737373] truncate leading-tight">
                {user.email}
              </div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            disabled={isLoggingOut}
            title="Sign out"
            className="p-1.5 text-[#737373] hover:text-[#F5F5F5] hover:bg-[#1A1A1A] rounded-md transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header with Global Platform Switcher */}
        <header className="h-14 px-4 sm:px-6 border-b border-[#1F1F1F] bg-[#0A0A0A]/85 backdrop-blur-md sticky top-0 z-30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="md:hidden p-1.5 text-[#A3A3A3] hover:text-[#F5F5F5] rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Prominent Global Platform Switcher */}
            <div
              role="group"
              aria-label="Automation Platform Switcher"
              className="flex items-center p-0.5 rounded-xl bg-[#121212] border border-[#262626] shadow-xs"
            >
              <button
                type="button"
                onClick={() => setPlatform("INSTAGRAM")}
                aria-pressed={platform === "INSTAGRAM"}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  platform === "INSTAGRAM"
                    ? "bg-[#1F1F1F] text-[#F5F5F5] border border-[#383838] shadow-xs"
                    : "text-[#737373] hover:text-[#D4D4D4]"
                }`}
              >
                <InstagramIcon
                  className={`w-3.5 h-3.5 ${
                    platform === "INSTAGRAM" ? "text-[#F472B6]" : "text-current"
                  }`}
                />
                <span>Instagram</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    instagramAccount?.healthStatus === "HEALTHY"
                      ? "bg-[#34D399]"
                      : "bg-[#525252]"
                  }`}
                  title={
                    instagramAccount
                      ? `Connected: @${instagramAccount.igUsername}`
                      : "Not connected"
                  }
                />
              </button>

              <button
                type="button"
                onClick={() => setPlatform("FACEBOOK")}
                aria-pressed={platform === "FACEBOOK"}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  platform === "FACEBOOK"
                    ? "bg-[#1F1F1F] text-[#F5F5F5] border border-[#383838] shadow-xs"
                    : "text-[#737373] hover:text-[#D4D4D4]"
                }`}
              >
                <FacebookIcon
                  className={`w-3.5 h-3.5 ${
                    platform === "FACEBOOK" ? "text-[#60A5FA]" : "text-current"
                  }`}
                />
                <span>Facebook</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    activeFacebookPage?.healthStatus === "HEALTHY"
                      ? "bg-[#34D399]"
                      : "bg-[#525252]"
                  }`}
                  title={
                    activeFacebookPage
                      ? `Connected: ${activeFacebookPage.pageName}`
                      : "Not connected"
                  }
                />
              </button>
            </div>

            <div className="hidden lg:flex items-center gap-2 text-xs font-mono text-[#737373]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#34D399]" />
              <span>
                {isFacebook ? "Facebook Graph" : "Meta Graph"} {activeApiVersion}
              </span>
              <span className="text-[#333333]">|</span>
              <span className="text-[#A3A3A3]">AES-256-GCM</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Link href="/dashboard/playground">
              <Button size="sm" variant="secondary" leftIcon={<Zap className="w-3.5 h-3.5" />}>
                <span className="hidden sm:inline">Test Playground</span>
                <span className="sm:hidden">Test</span>
              </Button>
            </Link>
            <a
              href={
                isFacebook
                  ? "https://developers.facebook.com/docs/messenger-platform"
                  : "https://developers.facebook.com/docs/instagram-platform"
              }
              target="_blank"
              rel="noreferrer"
              className="hidden xl:flex items-center gap-1 text-xs text-[#737373] hover:text-[#A3A3A3] transition-colors font-mono"
            >
              {isFacebook ? "Messenger Docs" : "Meta Docs"}{" "}
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </header>

        {/* Dynamic Page Content */}
        <main className="flex-1 p-6 md:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

export function DashboardShell(props: DashboardShellProps) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0A0A0A] text-[#737373]" />}>
      <DashboardShellInner {...props} />
    </Suspense>
  );
}
