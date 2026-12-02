"use client";

import * as React from "react";
import {
  BookOpen,
  Car,
  CircleHelp,
  Compass,
  ExternalLink,
  GitBranch,
  KeyRound,
  Loader2,
  LogOut,
  RotateCcw,
  Shield,
  ShieldCheck,
} from "lucide-react";
import { FontSizeToggle } from "@/components/font-size-toggle";
import type { MainUpdateItem } from "@/components/studio/main-update-popup-dialog";
import { NotificationPopover } from "@/components/studio/notification-popover";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatBranchBadgeSummary } from "@/lib/collab-ui-helpers";
import { TOPBAR_FAQ_ANCHOR_ID, getGuideHref } from "@/lib/help-topics";
import type { UserRole } from "@/modules/identity-session/domain/models";

interface TopBarProps {
  currentUserId?: string;
  username: string;
  userRole: UserRole;
  activeBranch: string;
  isMainBranch: boolean;
  isDirtyBranch: boolean;
  behindCount: number;
  aheadCount: number;
  syncingStatusText?: string | null;
  loggingOut: boolean;
  notifications: MainUpdateItem[];
  unreadCount: number;
  lastSeenSeq: number;
  skillCount: number;
  readyProviderCount: number;
  totalProviderCount: number;
  tourPending?: boolean;
  onResetDefault: () => void;
  onOpenSkills: () => void;
  onOpenProviders: () => void;
  onOpenGitSheet: () => void;
  onOpenGovernanceSheet: () => void;
  onStartTour: () => void;
  onMarkAllNotificationsSeen: () => void;
  onSyncFromNotification: () => void;
  onInspectCommit: (commitId: string) => void;
  onLogout: () => void;
}

export function TopBar({
  currentUserId,
  username,
  userRole,
  activeBranch,
  isMainBranch,
  isDirtyBranch,
  behindCount,
  aheadCount,
  syncingStatusText,
  loggingOut,
  notifications,
  unreadCount,
  lastSeenSeq,
  skillCount,
  readyProviderCount,
  totalProviderCount,
  tourPending = false,
  onResetDefault,
  onOpenSkills,
  onOpenProviders,
  onOpenGitSheet,
  onOpenGovernanceSheet,
  onStartTour,
  onMarkAllNotificationsSeen,
  onSyncFromNotification,
  onInspectCommit,
  onLogout,
}: TopBarProps) {
  const launchingTourRef = React.useRef(false);

  const branchSummary = formatBranchBadgeSummary({
    name: activeBranch,
    isProtected: isMainBranch,
    isDirty: isDirtyBranch,
    behindCount,
    aheadCount,
  });

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-border bg-card">
      <div className="mx-auto flex h-full max-w-[1480px] items-center justify-between gap-2 px-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Car className="h-4 w-4" />
          </span>
          <h1 className="hidden truncate text-sm font-semibold tracking-tight text-foreground lg:block lg:text-base">
            车载推荐 Prompt Studio
          </h1>

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour="topbar-branch"
            onClick={onOpenGitSheet}
            title={branchSummary.statusLabel}
            className="h-8 max-w-[230px] gap-1.5 px-2.5 text-xs"
          >
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate font-mono">{activeBranch}</span>
            {isDirtyBranch && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
            )}
            {behindCount > 0 && (
              <Badge variant="info" className="px-1 py-0 text-[10px] tabular-nums">
                -{behindCount}
              </Badge>
            )}
          </Button>

          {syncingStatusText && (
            <span className="hidden text-[11px] text-muted-foreground xl:inline">
              {syncingStatusText}
            </span>
          )}
        </div>

        <nav
          aria-label="全局工具栏"
          className="flex shrink-0 items-center gap-1.5 sm:gap-2"
        >
          <div data-tour="topbar-notifications" className="inline-flex">
            <NotificationPopover
              notifications={notifications}
              unreadCount={unreadCount}
              lastSeenSeq={lastSeenSeq}
              currentUserId={currentUserId}
              onMarkAllSeen={onMarkAllNotificationsSeen}
              onSyncFromNotification={onSyncFromNotification}
              onInspectCommit={onInspectCommit}
            />
          </div>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-tour="topbar-reset"
                disabled={isMainBranch}
                title={isMainBranch ? "受保护 main 分支不可重置" : "载入默认样例"}
                className="h-9 gap-1.5 px-2.5"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">载入默认</span>
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>载入默认样例？</AlertDialogTitle>
                <AlertDialogDescription>
                  将把当前分支的 Stage 1 与 Stage 2 编辑器内容重置为内置新能源晚高峰样例，已上传的 Skill 文档与已保存的对比记录保留不变。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>取消</AlertDialogCancel>
                <AlertDialogAction onClick={onResetDefault}>
                  确认载入
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour="topbar-skills"
            onClick={onOpenSkills}
            className="h-9 gap-1.5 px-2.5"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Skill库</span>
            <Badge variant="secondary" className="px-1.5 py-0 text-[11px] tabular-nums">
              {skillCount}
            </Badge>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-tour="topbar-providers"
            onClick={onOpenProviders}
            className="h-9 gap-1.5 px-2.5"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden md:inline">模型与Key</span>
            <Badge
              variant={readyProviderCount > 0 ? "success" : "secondary"}
              className="px-1.5 py-0 text-[11px] tabular-nums"
            >
              {readyProviderCount}/{totalProviderCount}
            </Badge>
          </Button>

          <div
            data-tour="topbar-prefs-governance"
            className="flex items-center gap-1.5"
          >
            <div className="hidden sm:flex sm:items-center sm:gap-1.5">
              <FontSizeToggle />
              <ThemeToggle />
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenGovernanceSheet}
              className="h-8 gap-1 px-2 text-xs"
              title="查看成员与主干权限"
            >
              {userRole === "main_maintainer" ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Shield className="h-3.5 w-3.5 text-muted-foreground" />
              )}
              <span className="hidden lg:inline">
                {userRole === "main_maintainer" ? "主干维护" : "分支编辑"}
              </span>
            </Button>
          </div>

          <DropdownMenu
            onOpenChange={(open) => {
              if (open) {
                launchingTourRef.current = false;
              }
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-tour="topbar-tour"
                title="帮助与使用手册"
                aria-label="打开帮助菜单"
                className="relative h-8 gap-1.5 px-2.5 text-xs"
              >
                <CircleHelp className="h-3.5 w-3.5 text-primary" />
                <span className="hidden 2xl:inline">帮助</span>
                {tourPending && (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-primary"
                  />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-64"
              onCloseAutoFocus={(e) => {
                if (launchingTourRef.current) {
                  launchingTourRef.current = false;
                  e.preventDefault();
                }
              }}
            >
              <DropdownMenuItem
                onSelect={() => {
                  launchingTourRef.current = true;
                  onStartTour();
                }}
                className="gap-2"
              >
                <Compass className="h-4 w-4 text-primary" />
                <span>新手引导（2 分钟交互导览）</span>
              </DropdownMenuItem>
              <DropdownMenuItem asChild className="gap-2">
                <a
                  href={getGuideHref()}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <BookOpen className="h-4 w-4 text-muted-foreground" />
                  <span>完整使用手册</span>
                  <ExternalLink className="ml-auto h-3.5 w-3.5 text-muted-foreground" />
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild className="gap-2">
                <a
                  href={getGuideHref(TOPBAR_FAQ_ANCHOR_ID)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <CircleHelp className="h-4 w-4 text-muted-foreground" />
                  <span>常见问题与排查</span>
                  <ExternalLink className="ml-auto h-3.5 w-3.5 text-muted-foreground" />
                </a>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex items-center gap-1.5 pl-1">
            <span
              className="max-w-[104px] truncate text-xs font-semibold text-foreground"
              title={username}
            >
              {username}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loggingOut}
              onClick={onLogout}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              {loggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span>{loggingOut ? "保存中" : "登出"}</span>
            </Button>
          </div>
        </nav>
      </div>
    </header>
  );
}
