"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, GitMerge, Loader2 } from "lucide-react";
import { CodeEditor } from "@/components/editor/code-editor";
import { ContextualHelpPopover } from "@/components/studio/contextual-help-popover";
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
import type {
  ConflictResolutionChoice,
  MergeConflictItem,
} from "@/modules/version-control/domain/models";
import { cn } from "@/lib/utils";

export interface ConflictContextPayload {
  mode: "sync-main" | "sync-head";
  branchName: string;
  conflicts: MergeConflictItem[];
}

interface ConflictResolverDialogProps {
  open: boolean;
  context: ConflictContextPayload | null;
  submitting: boolean;
  errorMessage?: string | null;
  onCancel: () => void;
  onResolveSubmit: (
    context: ConflictContextPayload,
    resolutions: Record<string, ConflictResolutionChoice>,
  ) => Promise<void>;
}

export function ConflictResolverDialog({
  open,
  context,
  submitting,
  errorMessage,
  onCancel,
  onResolveSubmit,
}: ConflictResolverDialogProps) {
  const [selectedIdx, setSelectedIdx] = React.useState(0);
  const [choices, setChoices] = React.useState<
    Record<string, ConflictResolutionChoice>
  >({});

  React.useEffect(() => {
    if (open && context) {
      setSelectedIdx(0);
      setChoices({});
    }
  }, [open, context]);

  if (!context) return null;

  const active = context.conflicts[selectedIdx] ?? context.conflicts[0] ?? null;
  const resolvedCount = context.conflicts.filter((c) => Boolean(choices[c.id])).length;
  const allResolved = resolvedCount === context.conflicts.length && context.conflicts.length > 0;

  const chooseSide = (
    item: MergeConflictItem,
    choice: "ours" | "theirs" | "custom",
    customValue?: string | null,
  ) => {
    setChoices((prev) => ({
      ...prev,
      [item.id]: {
        choice,
        customValue:
          choice === "custom"
            ? (customValue ?? item.oursValue ?? item.theirsValue ?? "")
            : undefined,
      },
    }));
  };

  const activeChoice = active ? choices[active.id] : undefined;
  const activeCustomText = active
    ? activeChoice?.choice === "custom"
      ? (activeChoice.customValue ?? "")
      : activeChoice?.choice === "ours"
        ? (active.oursValue ?? "")
        : activeChoice?.choice === "theirs"
          ? (active.theirsValue ?? "")
          : (active.oursValue ?? active.theirsValue ?? "")
    : "";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="flex max-h-[88vh] max-w-5xl flex-col gap-3 overflow-hidden">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <span>
                解决合并冲突（{context.mode === "sync-main" ? "从 main 同步" : "拉取分支最新提交"} ·{" "}
                {context.branchName}）
              </span>
              <Badge variant={allResolved ? "success" : "warning"} className="tabular-nums">
                已处理 {resolvedCount}/{context.conflicts.length}
              </Badge>
            </DialogTitle>
            <ContextualHelpPopover topicId="git-conflicts-resolve" />
          </div>
          <DialogDescription>
            逐项选择保留当前分支、目标版本，或在下方融合编辑器中手动合并后生成提交。
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden md:grid-cols-[220px_minmax(0,1fr)]">
          <ScrollArea className="max-h-[58vh] rounded-xl border border-border bg-muted/25 p-2">
            <div className="space-y-1">
              {context.conflicts.map((item, idx) => {
                const resolved = Boolean(choices[item.id]);
                const isSelected = idx === selectedIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedIdx(idx)}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                      isSelected
                        ? "bg-accent font-semibold text-accent-foreground"
                        : "hover:bg-muted",
                    )}
                  >
                    <span className="truncate">{item.label}</span>
                    {resolved ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                        待选
                      </Badge>
                    )}
                  </button>
                );
              })}
            </div>
          </ScrollArea>

          {active && (
            <ScrollArea className="max-h-[58vh] pr-2">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{active.label}</span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {active.conflictType}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={activeChoice?.choice === "ours" ? "default" : "outline"}
                      onClick={() => chooseSide(active, "ours")}
                      className="h-7 px-2.5 text-xs"
                    >
                      {active.oursValue === null ? "采用我的（删除）" : "采用当前分支"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={activeChoice?.choice === "theirs" ? "default" : "outline"}
                      onClick={() => chooseSide(active, "theirs")}
                      className="h-7 px-2.5 text-xs"
                    >
                      {active.theirsValue === null ? "采用目标（删除）" : "采用目标版本"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={activeChoice?.choice === "custom" ? "default" : "outline"}
                      onClick={() => chooseSide(active, "custom", activeCustomText)}
                      className="h-7 px-2.5 text-xs"
                    >
                      手动融合
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2.5 lg:grid-cols-3">
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      共同祖先（Base）
                    </div>
                    <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-muted/30 p-2 font-mono text-[11px] whitespace-pre-wrap break-words">
                      {active.baseValue ?? "（不存在）"}
                    </pre>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                      当前分支（Ours）
                    </div>
                    <pre className="max-h-40 overflow-auto rounded-lg border border-blue-300/60 bg-blue-50/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-words dark:border-blue-800 dark:bg-blue-950/30">
                      {active.oursValue ?? "（已删除）"}
                    </pre>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      {context.mode === "sync-main" ? "主干最新（Theirs）" : "分支最新（Theirs）"}
                    </div>
                    <pre className="max-h-40 overflow-auto rounded-lg border border-emerald-300/60 bg-emerald-50/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-words dark:border-emerald-800 dark:bg-emerald-950/30">
                      {active.theirsValue ?? "（已删除）"}
                    </pre>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-foreground">
                    融合结果预览（切换为「手动融合」可直接编辑）
                  </div>
                  <CodeEditor
                    value={activeCustomText}
                    onChange={(val) => chooseSide(active, "custom", val)}
                    readOnly={activeChoice?.choice !== "custom"}
                    language={active.key.includes("Fence") || active.key.includes("Snapshot") ? "json" : "markdown"}
                    minHeight="150px"
                    maxHeight="220px"
                    ariaLabel={`融合结果 ${active.label}`}
                    title={`融合结果 · ${active.label}`}
                    toolbarMode="compact"
                  />
                </div>
              </div>
            </ScrollArea>
          )}
        </div>

        {errorMessage && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!allResolved || submitting}
            onClick={() => void onResolveSubmit(context, choices)}
            className="gap-1.5"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <GitMerge className="h-3.5 w-3.5" />
            )}
            <span>确认解决并完成同步</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
