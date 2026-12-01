"use client";

import * as React from "react";
import { AlertTriangle, Loader2, LogOut, RefreshCw } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

interface SessionEvictedDialogProps {
  open: boolean;
  username: string;
  evictedByDevice?: string;
  onLogout: () => Promise<void>;
  onRelogin: () => Promise<void>;
}

export function SessionEvictedDialog({
  open,
  username,
  evictedByDevice,
  onLogout,
  onRelogin,
}: SessionEvictedDialogProps) {
  const [busyAction, setBusyAction] = React.useState<"logout" | "relogin" | null>(null);

  const handleLogout = async () => {
    setBusyAction("logout");
    try {
      await onLogout();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRelogin = async () => {
    setBusyAction("relogin");
    try {
      await onRelogin();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <AlertDialog open={open}>
      <AlertDialogContent
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>当前账号已在其他设备登录</span>
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-1.5 pt-1 text-sm leading-relaxed">
            <span className="block">
              账号 <strong className="text-foreground">{username}</strong>{" "}
              已在{evictedByDevice ? `「${evictedByDevice}」` : "其他设备"}上线，当前设备连接已被下线并停止同步，此前已保存进度完整保留在云端。
            </span>
            <span className="block text-xs">
              您可以选择直接登出，或重新登录以接管账号并下线另一台设备。
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={busyAction !== null}
            onClick={() => void handleLogout()}
            className="gap-1.5"
          >
            {busyAction === "logout" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="h-3.5 w-3.5" />
            )}
            <span>登出</span>
          </Button>
          <Button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleRelogin()}
            className="gap-1.5"
          >
            {busyAction === "relogin" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>重新登录</span>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
