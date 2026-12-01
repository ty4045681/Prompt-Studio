"use client";

import * as React from "react";
import { GitCommitHorizontal, GitMerge, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

export interface MainUpdateItem {
  seq: number;
  commitId: string;
  sourceBranch: string;
  actorUserId?: string;
  actorUsername: string;
  title: string;
  summary: { text: string };
  createdAt: string;
}

interface MainUpdatePopupDialogProps {
  open: boolean;
  updates: MainUpdateItem[];
  onSyncNow: () => void;
  onViewMain: () => void;
  onDismiss: () => void;
}

export function MainUpdatePopupDialog({
  open,
  updates,
  onSyncNow,
  onViewMain,
  onDismiss,
}: MainUpdatePopupDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDismiss()}>
      <DialogContent className="flex max-h-[88vh] max-w-xl flex-col gap-4 overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>主干分支 main 有 {updates.length} 笔新变动</span>
          </DialogTitle>
          <DialogDescription>
            在您离线期间，团队成员已向主干合并了以下更新，完整记录已同步至顶部通知栏。
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-[45vh] pr-2">
          <div className="space-y-2.5">
            {updates.map((item) => (
              <div
                key={item.seq}
                className="space-y-1.5 rounded-xl border border-border bg-muted/35 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <Badge variant="info">{item.actorUsername}</Badge>
                    <span className="font-semibold text-foreground">{item.title}</span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {item.commitId}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                    <GitCommitHorizontal className="h-3 w-3" />
                    {item.sourceBranch}
                  </span>
                  <span>·</span>
                  <span>{item.summary?.text || "更新了主干配置"}</span>
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
            稍后处理
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onViewMain}>
            查看主干基线
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={onSyncNow}
            className="gap-1.5"
          >
            <GitMerge className="h-3.5 w-3.5" />
            对比并同步当前分支
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
