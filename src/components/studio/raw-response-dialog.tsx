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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { RenderedPrompt } from "@/types/studio";

interface RawResponseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  rawResponse: string;
  renderedPrompt?: RenderedPrompt | null;
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split("\n").length;
}

export function RawResponseDialog({
  open,
  onOpenChange,
  title,
  rawResponse,
  renderedPrompt,
}: RawResponseDialogProps) {
  const [activeTab, setActiveTab] = React.useState<"raw" | "prompt">("raw");
  const [copiedKey, setCopiedKey] = React.useState<
    "main" | "system" | "user" | null
  >(null);

  React.useEffect(() => {
    if (open) {
      setActiveTab("raw");
      setCopiedKey(null);
    }
  }, [open]);

  const formattedRaw = React.useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(rawResponse), null, 2);
    } catch {
      return rawResponse;
    }
  }, [rawResponse]);

  const handleCopy = async (
    key: "main" | "system" | "user",
    text: string,
  ) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const activeText =
    activeTab === "prompt" && renderedPrompt
      ? `=== System Message ===\n${renderedPrompt.system}\n\n=== User Message ===\n${renderedPrompt.user}`
      : formattedRaw;

  const activeChars = activeText.length;
  const activeLines = countLines(activeText);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-4xl flex-col gap-3 overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as "raw" | "prompt")}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <TabsList>
                <TabsTrigger value="raw">原始模型响应</TabsTrigger>
                {renderedPrompt && (
                  <TabsTrigger value="prompt">实发完整 Prompt</TabsTrigger>
                )}
              </TabsList>
              <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                {activeChars} 字符 · {activeLines} 行
              </Badge>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-1 text-xs"
              onClick={() => void handleCopy("main", activeText)}
            >
              {copiedKey === "main" ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {activeTab === "prompt" ? "复制完整 Prompt" : "复制原始响应"}
            </Button>
          </div>

          <TabsContent
            value="raw"
            className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1"
          >
            <pre className="rounded-xl border border-border bg-muted/60 p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-foreground">
              {formattedRaw || "（无响应内容）"}
            </pre>
          </TabsContent>

          {renderedPrompt && (
            <TabsContent
              value="prompt"
              className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1"
            >
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">
                      System Message（{renderedPrompt.system.length} 字符）
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleCopy("system", renderedPrompt.system)}
                    >
                      {copiedKey === "system" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制 System
                    </Button>
                  </div>
                  <pre className="rounded-xl border border-border bg-muted/60 p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-foreground">
                    {renderedPrompt.system || "（空）"}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">
                      User Message（{renderedPrompt.user.length} 字符）
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => void handleCopy("user", renderedPrompt.user)}
                    >
                      {copiedKey === "user" ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制 User
                    </Button>
                  </div>
                  <pre className="rounded-xl border border-border bg-muted/60 p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-foreground">
                    {renderedPrompt.user || "（空）"}
                  </pre>
                </div>
              </div>
            </TabsContent>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
