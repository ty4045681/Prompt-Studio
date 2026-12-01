"use client";

import * as React from "react";
import { ALargeSmall, Minus, Plus, RotateCcw } from "lucide-react";
import {
  FONT_SIZE_ORDER,
  FONT_SIZE_PRESETS,
  useFontSize,
} from "@/components/font-size-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export function FontSizeToggle() {
  const {
    fontSize,
    preset,
    setFontSize,
    increase,
    decrease,
    reset,
    canIncrease,
    canDecrease,
  } = useFontSize();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="调节界面字号"
          title="调节全局界面与编辑器字号"
          className="h-9 gap-1.5 px-2.5"
        >
          <ALargeSmall className="h-4 w-4" />
          <span className="hidden text-xs sm:inline">
            {mounted ? preset.label : "标准"}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-foreground">界面字号</span>
            <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
              {preset.basePx}px
            </Badge>
          </div>
          {fontSize !== "md" && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={reset}
              className="h-7 gap-1 px-2 text-xs text-muted-foreground"
            >
              <RotateCcw className="h-3 w-3" />
              重置
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canDecrease}
            onClick={decrease}
            aria-label="减小字号"
            className="h-8 w-8 shrink-0 p-0"
          >
            <Minus className="h-3.5 w-3.5" />
          </Button>

          <div
            role="radiogroup"
            aria-label="字号档位"
            className="grid flex-1 grid-cols-4 gap-1 rounded-lg border border-border bg-muted p-0.5"
          >
            {FONT_SIZE_ORDER.map((level) => {
              const item = FONT_SIZE_PRESETS[level];
              const active = fontSize === level;
              return (
                <button
                  key={level}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setFontSize(level)}
                  className={cn(
                    "cursor-pointer rounded-md py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canIncrease}
            onClick={increase}
            aria-label="增大字号"
            className="h-8 w-8 shrink-0 p-0"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="space-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2">
          <div className="text-sm text-foreground">
            推荐场景：晚高峰低电量沿途补能
          </div>
          <code className="block font-mono text-xs text-muted-foreground">
            {"{{stage1_result}}"} · editor {preset.editorPx}px
          </code>
        </div>
      </PopoverContent>
    </Popover>
  );
}
