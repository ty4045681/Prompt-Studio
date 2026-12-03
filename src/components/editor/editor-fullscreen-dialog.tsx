"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Maximize2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { EditorVariableSpec } from "@/lib/editor/variable-highlight";
import { cn } from "@/lib/utils";

export interface EditorFullscreenDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  readOnly?: boolean;
  variables?: readonly EditorVariableSpec[];
  accent?: "stage1" | "stage2" | "default";
  onInsertVariable?: (key: string) => void;
  children: React.ReactNode;
}

export function EditorFullscreenDialog({
  open,
  onOpenChange,
  title,
  readOnly = false,
  variables,
  accent = "default",
  onInsertVariable,
  children,
}: EditorFullscreenDialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[56] bg-slate-950/55 backdrop-blur-[1px] transition-opacity" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            const target = e.target;
            if (
              target instanceof Element &&
              (target.closest("[data-editor-search-panel]") ||
                target.closest(".cm-tooltip-autocomplete"))
            ) {
              e.preventDefault();
            }
          }}
          className="fixed top-1/2 left-1/2 z-[57] flex h-[88vh] w-[94vw] max-w-6xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl focus:outline-none"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <Maximize2 className="h-4 w-4 shrink-0 text-muted-foreground" />
              <DialogPrimitive.Title className="truncate text-sm font-semibold">
                {title}
              </DialogPrimitive.Title>
              {readOnly && (
                <Badge variant="secondary" className="text-[11px]">
                  只读模式
                </Badge>
              )}
            </div>

            <DialogPrimitive.Close
              aria-label="退出全屏编辑"
              title="退出全屏 (Esc)"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </div>

          {variables && variables.length > 0 && !readOnly && onInsertVariable && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-muted/30 px-5 py-2">
              <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                插入变量：
              </span>
              {variables.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => onInsertVariable(v.key)}
                  title={`点击在光标处插入 {{${v.key}}}（${v.label}）`}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    accent === "stage1"
                      ? "border-[var(--stage1-border)] bg-[var(--stage1-soft)] text-[var(--stage1-fg)] hover:opacity-90"
                      : accent === "stage2"
                        ? "border-[var(--stage2-border)] bg-[var(--stage2-soft)] text-[var(--stage2-fg)] hover:opacity-90"
                        : "border-border bg-card text-foreground hover:bg-muted",
                  )}
                >
                  <span className="font-mono">{`{{${v.key}}}`}</span>
                  <span>{v.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col p-3">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
