"use client";

import * as React from "react";
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatTokenCount, resolveTokenBreakdown } from "@/lib/token-usage";
import { cn } from "@/lib/utils";
import type { TokenUsage } from "@/types/studio";

interface TokenUsageDisplayProps {
  usage: TokenUsage | null;
  compact?: boolean;
}

export function TokenUsageDisplay({
  usage,
  compact = false,
}: TokenUsageDisplayProps) {
  if (!usage) {
    return (
      <span className="font-mono text-[11px] text-muted-foreground">
        未返回 Token 统计
      </span>
    );
  }

  const b = resolveTokenBreakdown(usage);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          aria-label={`查看 Token 计算明细，总计 ${b.total} tokens`}
          className={cn(
            "group flex flex-col items-start gap-1 rounded-lg border border-transparent px-1.5 py-1 text-left transition-colors hover:border-border hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
            compact ? "w-full" : "min-w-[140px] max-w-[190px]",
          )}
        >
          <div className="flex w-full items-center justify-between gap-1.5">
            <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
              {formatTokenCount(b.total)} tok
            </span>
            <Info className="h-3 w-3 shrink-0 text-muted-foreground opacity-65 transition-opacity group-hover:opacity-100" />
          </div>

          {/* 6px proportional stacked bar */}
          <div
            className={cn(
              "flex h-1.5 w-full overflow-hidden rounded-full bg-muted gap-[1px]",
              !compact && "min-w-[116px]",
            )}
          >
            {b.inputPct > 0 && (
              <span
                style={{ width: `${b.inputPct}%` }}
                className="h-full bg-blue-500 dark:bg-blue-400"
              />
            )}
            {b.reasoningPct > 0 && (
              <span
                style={{ width: `${b.reasoningPct}%` }}
                className="h-full bg-violet-500 dark:bg-violet-400"
              />
            )}
            {b.unattributedPct > 0 && (
              <span
                style={{ width: `${b.unattributedPct}%` }}
                className="h-full bg-amber-500 dark:bg-amber-400"
              />
            )}
            {b.outputPct > 0 && (
              <span
                style={{ width: `${b.outputPct}%` }}
                className="h-full bg-emerald-500 dark:bg-emerald-400"
              />
            )}
          </div>

          {/* Micro-formula line */}
          <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 font-mono text-[10px] leading-tight text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-0.5">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500 dark:bg-blue-400" />
              {formatTokenCount(b.input)}
            </span>
            {(b.hasReasoning || b.reasoningReported) && (
              <>
                <span>+</span>
                <span className="inline-flex items-center gap-0.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-violet-500 dark:bg-violet-400" />
                  {formatTokenCount(b.reasoning)}
                </span>
              </>
            )}
            {b.unattributed > 0 && (
              <>
                <span>+</span>
                <span className="inline-flex items-center gap-0.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-400" />
                  {formatTokenCount(b.unattributed)}
                </span>
              </>
            )}
            <span>+</span>
            <span className="inline-flex items-center gap-0.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              {formatTokenCount(b.output)}
            </span>
          </div>
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        onClick={(e) => e.stopPropagation()}
        className="w-80 space-y-3 p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">
            Token 计算明细
          </span>
          <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
            {formatTokenCount(b.total)} tok
          </Badge>
        </div>

        {/* Visual Equation Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex flex-col rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 dark:border-blue-800 dark:bg-blue-950/60">
            <span className="text-[10px] font-medium text-blue-700 dark:text-blue-300">
              输入
            </span>
            <span className="font-mono text-xs font-semibold text-blue-900 tabular-nums dark:text-blue-100">
              {formatTokenCount(b.input)}
            </span>
          </div>

          {(b.hasReasoning || b.reasoningReported) && (
            <>
              <span className="font-mono text-xs font-semibold text-muted-foreground">
                +
              </span>
              <div className="flex flex-col rounded-lg border border-violet-200 bg-violet-50 px-2 py-1 dark:border-violet-800 dark:bg-violet-950/60">
                <span className="text-[10px] font-medium text-violet-700 dark:text-violet-300">
                  推理
                </span>
                <span className="font-mono text-xs font-semibold text-violet-900 tabular-nums dark:text-violet-100">
                  {formatTokenCount(b.reasoning)}
                </span>
              </div>
            </>
          )}

          {b.unattributed > 0 && (
            <>
              <span className="font-mono text-xs font-semibold text-muted-foreground">
                +
              </span>
              <div className="flex flex-col rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 dark:border-amber-800 dark:bg-amber-950/60">
                <span className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  隐含推理
                </span>
                <span className="font-mono text-xs font-semibold text-amber-900 tabular-nums dark:text-amber-100">
                  {formatTokenCount(b.unattributed)}
                </span>
              </div>
            </>
          )}

          <span className="font-mono text-xs font-semibold text-muted-foreground">
            +
          </span>
          <div className="flex flex-col rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 dark:border-emerald-800 dark:bg-emerald-950/60">
            <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              输出
            </span>
            <span className="font-mono text-xs font-semibold text-emerald-900 tabular-nums dark:text-emerald-100">
              {formatTokenCount(b.output)}
            </span>
          </div>

          <span className="font-mono text-xs font-semibold text-muted-foreground">
            =
          </span>
          <div className="flex flex-col rounded-lg border border-border bg-muted/60 px-2 py-1">
            <span className="text-[10px] font-medium text-muted-foreground">
              总计
            </span>
            <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
              {formatTokenCount(b.total)}
            </span>
          </div>
        </div>

        {/* 8px Proportional Stacked Bar */}
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted gap-[1px]">
          {b.inputPct > 0 && (
            <span
              style={{ width: `${b.inputPct}%` }}
              className="h-full bg-blue-500 dark:bg-blue-400"
            />
          )}
          {b.reasoningPct > 0 && (
            <span
              style={{ width: `${b.reasoningPct}%` }}
              className="h-full bg-violet-500 dark:bg-violet-400"
            />
          )}
          {b.unattributedPct > 0 && (
            <span
              style={{ width: `${b.unattributedPct}%` }}
              className="h-full bg-amber-500 dark:bg-amber-400"
            />
          )}
          {b.outputPct > 0 && (
            <span
              style={{ width: `${b.outputPct}%` }}
              className="h-full bg-emerald-500 dark:bg-emerald-400"
            />
          )}
        </div>

        {/* Structured Breakdown Table */}
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-blue-500 dark:bg-blue-400" />
              <span className="text-foreground">输入</span>
              {b.cached > 0 && (
                <Badge variant="info" className="px-1.5 py-0 text-[10px] tabular-nums">
                  缓存命中 {formatTokenCount(b.cached)}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums">
              <span className="text-muted-foreground">
                {b.inputPct.toFixed(1)}%
              </span>
              <span className="w-16 text-right font-medium text-foreground">
                {formatTokenCount(b.input)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-violet-500 dark:bg-violet-400" />
              <span
                className={
                  b.hasReasoning || b.reasoningReported
                    ? "text-foreground"
                    : "text-muted-foreground"
                }
              >
                推理
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums">
              {b.hasReasoning || b.reasoningReported ? (
                <>
                  <span className="text-muted-foreground">
                    {b.reasoningPct.toFixed(1)}%
                  </span>
                  <span className="w-16 text-right font-medium text-foreground">
                    {formatTokenCount(b.reasoning)}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">0（模型未拆分）</span>
              )}
            </div>
          </div>

          {b.unattributed > 0 && (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" />
                <span className="text-foreground">隐含推理</span>
              </div>
              <div className="flex items-center gap-2 font-mono tabular-nums">
                <span className="text-muted-foreground">
                  {b.unattributedPct.toFixed(1)}%
                </span>
                <span className="w-16 text-right font-medium text-foreground">
                  {formatTokenCount(b.unattributed)}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              <span className="text-foreground">输出</span>
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums">
              <span className="text-muted-foreground">
                {b.outputPct.toFixed(1)}%
              </span>
              <span className="w-16 text-right font-medium text-foreground">
                {formatTokenCount(b.output)}
              </span>
            </div>
          </div>
        </div>

        {(b.completionIncludedReasoning || b.unattributed > 0) && (
          <div className="border-t border-border pt-2 font-mono text-[11px] text-muted-foreground tabular-nums">
            {b.completionIncludedReasoning
              ? `输出 = completion(${formatTokenCount(b.completionRaw)}) − 推理(${formatTokenCount(b.reasoning)})`
              : `隐含推理 = total(${formatTokenCount(b.total)}) − (输入 + 输出)`}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
