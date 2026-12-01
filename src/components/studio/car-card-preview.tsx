"use client";

import * as React from "react";
import { Bell, Cpu, Mic, Sparkles } from "lucide-react";
import {
  getReminderBadgeStyle,
  getUrgencyBadgeStyle,
} from "@/components/studio/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Stage2Output } from "@/types/studio";

interface CarCardPreviewProps {
  modelLabel: string;
  scene: string;
  domain: string;
  output: Stage2Output;
  compact?: boolean;
}

export function CarCardPreview({
  modelLabel,
  scene,
  domain,
  output,
  compact = false,
}: CarCardPreviewProps) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-border bg-muted/40 p-4",
        compact ? "space-y-3" : "grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]",
      )}
    >
      {/* 车机中控模拟屏幕卡片 */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--stage2)]" />
              <span className="truncate font-medium text-foreground">{modelLabel}</span>
              <span>·</span>
              <span className="truncate">{domain}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge className={getUrgencyBadgeStyle(output.urgency_level)}>
                紧急:{output.urgency_level}
              </Badge>
              <Badge className={getReminderBadgeStyle(output.reminder_level)}>
                <Bell className="h-3 w-3" />
                {output.reminder_level}
              </Badge>
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-base font-semibold leading-snug break-words text-foreground">
              {output.card_title}
            </div>
            <p className="text-sm leading-relaxed break-words text-muted-foreground">
              {output.card_body}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {output.card_buttons.length > 0 ? (
            output.card_buttons.map((btn, idx) => (
              <span
                key={`${btn}-${idx}`}
                className={cn(
                  "inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-medium",
                  idx === 0
                    ? "bg-[var(--stage2)] text-white"
                    : "border border-border bg-muted text-foreground",
                )}
              >
                {btn}
              </span>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">（无交互按钮）</span>
          )}
        </div>
      </div>

      {/* TTS 播报与工具调用条 */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Mic className="h-3.5 w-3.5 text-[var(--stage2)]" />
            <span>语音播报（{scene}）</span>
          </div>
          <p className="rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-sm leading-relaxed break-words text-foreground">
            “{output.broadcast_text}”
          </p>
        </div>

        <div className="space-y-1 border-t border-border pt-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Cpu className="h-3.5 w-3.5" />
            <span>调用工具</span>
          </div>
          <code className="block rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs break-all text-foreground">
            {output.selected_tool}
          </code>
        </div>
      </div>
    </div>
  );
}
