"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { RenderedPrompt } from "@/types/studio";

interface PromptPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  rendered: RenderedPrompt | null;
}

export function PromptPreviewDialog({
  open,
  onOpenChange,
  title,
  rendered,
}: PromptPreviewDialogProps) {
  const [copiedField, setCopiedField] = React.useState<"system" | "user" | null>(
    null,
  );

  const handleCopy = async (field: "system" | "user", content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1500);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-4xl flex-col gap-3 overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        {rendered && (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Badge variant="info">
                已替换变量：{rendered.usedVariables.length}
              </Badge>
              {rendered.appendedVariables.length > 0 && (
                <Badge variant="warning">
                  末尾自动追加：{rendered.appendedVariables.join(", ")}
                </Badge>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      System Message（{rendered.system.length} 字符）
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleCopy("system", rendered.system)}
                    >
                      {copiedField === "system" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制
                    </Button>
                  </div>
                  <pre className="rounded-xl border border-border bg-muted/60 p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-foreground">
                    {rendered.system || "（空）"}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      User Message（{rendered.user.length} 字符）
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleCopy("user", rendered.user)}
                    >
                      {copiedField === "user" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制
                    </Button>
                  </div>
                  <pre className="rounded-xl border border-border bg-muted/60 p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-foreground">
                    {rendered.user || "（空）"}
                  </pre>
                </div>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
