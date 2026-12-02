"use client";

import * as React from "react";
import { CircleHelp, ExternalLink } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getGuideHref, getHelpTopic, type HelpTopicId } from "@/lib/help-topics";
import { cn } from "@/lib/utils";

/**
 * Compact contextual `?` help popover anchored next to studio panels, toolbars, and drawer titles.
 */
export function ContextualHelpPopover({
  topicId,
  align = "start",
  side = "bottom",
  className,
}: {
  topicId: HelpTopicId;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  className?: string;
}) {
  const topic = getHelpTopic(topicId);
  const label = `查看「${topic.title}」帮助`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className={cn(
            "inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-muted/50 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        collisionPadding={16}
        onEscapeKeyDown={(e) => e.stopPropagation()}
        className="z-[55] max-h-[75vh] w-80 space-y-3 overflow-y-auto p-4 text-left"
      >
        <div className="flex items-start gap-2">
          <CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="text-sm font-semibold leading-snug text-foreground">
              {topic.title}
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {topic.summary}
            </p>
          </div>
        </div>

        <ul className="space-y-1.5 border-t border-border/70 pt-2.5 text-xs leading-relaxed text-foreground/90">
          {topic.bullets.map((bullet) => (
            <li key={bullet} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70"
              />
              <span>{bullet}</span>
            </li>
          ))}
        </ul>

        <div className="border-t border-border/70 pt-2.5">
          <a
            href={getGuideHref(topic.anchorId)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>查看手册完整章节</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}
