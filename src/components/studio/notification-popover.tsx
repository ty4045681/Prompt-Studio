"use client";

import * as React from "react";
import { Bell, CheckCheck, GitMerge } from "lucide-react";
import type { MainUpdateItem } from "@/components/studio/main-update-popup-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface NotificationPopoverProps {
  notifications: MainUpdateItem[];
  unreadCount: number;
  lastSeenSeq: number;
  currentUserId?: string;
  onMarkAllSeen: () => void;
  onSyncFromNotification: () => void;
  onInspectCommit: (commitId: string) => void;
}

export function NotificationPopover({
  notifications,
  unreadCount,
  lastSeenSeq,
  currentUserId,
  onMarkAllSeen,
  onSyncFromNotification,
  onInspectCommit,
}: NotificationPopoverProps) {
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="主干更新通知栏"
          className="relative h-9 gap-1.5 px-2.5"
        >
          <Bell className="h-3.5 w-3.5" />
          {unreadCount > 0 && (
            <Badge
              variant="danger"
              className="px-1.5 py-0 text-[10px] leading-4 tabular-nums"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-[380px] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold">主干更新通知</span>
            {unreadCount > 0 && (
              <Badge variant="info" className="text-[11px] tabular-nums">
                {unreadCount} 未读
              </Badge>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={unreadCount === 0}
            onClick={onMarkAllSeen}
            className="h-7 gap-1 px-2 text-xs"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            全部已读
          </Button>
        </div>

        {notifications.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            暂无主干合并动态
          </div>
        ) : (
          <ScrollArea className="max-h-80">
            <div className="divide-y divide-border">
              {notifications.map((item) => {
                const isUnread =
                  item.seq > lastSeenSeq &&
                  (!currentUserId || item.actorUserId !== currentUserId);
                return (
                  <div
                    key={item.seq}
                    className={cn(
                      "space-y-1.5 px-4 py-3 text-xs",
                      isUnread && "bg-primary/5",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {isUnread && (
                          <span className="h-2 w-2 rounded-full bg-primary" />
                        )}
                        <span className="font-semibold text-foreground">
                          {item.actorUsername}
                        </span>
                        <span className="text-muted-foreground">合入 main</span>
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {new Date(item.createdAt).toLocaleString("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <div className="font-medium text-foreground">{item.title}</div>
                    <p className="text-[11px] text-muted-foreground">
                      {item.sourceBranch} · {item.summary?.text || "更新了主干基线"}
                    </p>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onInspectCommit(item.commitId);
                        }}
                        className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                      >
                        查看提交详情
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onSyncFromNotification();
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        <GitMerge className="h-3 w-3" />
                        同步当前分支
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}
