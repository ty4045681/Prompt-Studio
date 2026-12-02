"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Check, Copy, ExternalLink, Lightbulb } from "lucide-react";
import {
  sanitizeManualHref,
  type ManualBlock,
  type ManualInline,
} from "@/lib/manual-markdown";
import { cn } from "@/lib/utils";

export interface ManualMarkdownRendererProps {
  blocks: ManualBlock[];
  /**
   * 专为后续切换第三方 Markdown 组件（如 react-markdown）预留的章节原始 Markdown 文本。
   * 当前版本消费结构化的 `blocks`，待切换第三方渲染器时仅需替换本组件与 `manual-markdown.ts`，
   * 无需改动 `ManualReader` 外框。
   */
  rawMarkdown?: string;
  className?: string;
}

const BLOCKQUOTE_TONE_CONFIG: Record<
  "default" | "tip" | "warning",
  {
    containerClass: string;
    label: string | null;
    Icon: React.ComponentType<{ className?: string }> | null;
  }
> = {
  tip: {
    containerClass:
      "border-emerald-500/70 bg-emerald-50/75 text-emerald-950 dark:border-emerald-500/60 dark:bg-emerald-950/35 dark:text-emerald-100 print:border-emerald-600 print:bg-emerald-50 print:text-emerald-950",
    label: null,
    Icon: Lightbulb,
  },
  warning: {
    containerClass:
      "border-amber-500/80 bg-amber-50/85 text-amber-950 dark:border-amber-500/60 dark:bg-amber-950/35 dark:text-amber-100 print:border-amber-600 print:bg-amber-50 print:text-amber-950",
    label: null,
    Icon: AlertTriangle,
  },
  default: {
    containerClass: "border-border bg-muted/40 text-foreground/90",
    label: null,
    Icon: null,
  },
};

const SUB_HEADING_CLASSES: Record<4 | 5 | 6, string> = {
  4: "mt-6 mb-2 text-base font-semibold tracking-tight text-foreground",
  5: "mt-5 mb-1.5 text-sm font-semibold text-foreground",
  6: "mt-4 mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
};

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy fallback
  }

  if (typeof window === "undefined") {
    return false;
  }

  try {
    const textarea = window.document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    window.document.body.appendChild(textarea);
    textarea.select();
    const ok = window.document.execCommand("copy");
    window.document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function renderInlineNodes(inlines: ManualInline[], keyPrefix: string): React.ReactNode[] {
  return inlines.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return <React.Fragment key={key}>{node.text}</React.Fragment>;
      case "strong":
        return (
          <strong key={key} className="font-semibold text-foreground">
            {node.text}
          </strong>
        );
      case "code":
        return (
          <code
            key={key}
            className="rounded-md border border-border/60 bg-muted px-1.5 py-0.5 font-mono text-[0.86em] text-foreground"
          >
            {node.text}
          </code>
        );
      case "link": {
        const safeHref = sanitizeManualHref(node.href);
        if (safeHref === null) {
          return <React.Fragment key={key}>{node.text}</React.Fragment>;
        }
        const isExternal = /^https?:\/\//i.test(safeHref);
        if (isExternal) {
          return (
            <a
              key={key}
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-primary underline decoration-primary/40 underline-offset-4 transition-colors hover:decoration-primary"
            >
              <span>{node.text}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            </a>
          );
        }
        if (
          safeHref.startsWith("/") &&
          !safeHref.startsWith("//") &&
          !safeHref.startsWith("/\\")
        ) {
          return (
            <Link
              key={key}
              href={safeHref}
              className="font-medium text-primary underline decoration-primary/40 underline-offset-4 transition-colors hover:decoration-primary"
            >
              {node.text}
            </Link>
          );
        }
        if (safeHref.startsWith("#")) {
          return (
            <a
              key={key}
              href={safeHref}
              className="font-medium text-primary underline decoration-primary/40 underline-offset-4 transition-colors hover:decoration-primary"
            >
              {node.text}
            </a>
          );
        }
        return <React.Fragment key={key}>{node.text}</React.Fragment>;
      }
    }
  });
}

function CodeBlockCard({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1800);
  };

  return (
    <div className="manual-avoid-break manual-code-card my-4 overflow-hidden rounded-lg border border-border bg-muted/50 dark:bg-slate-900/70 print:border-slate-300 print:bg-slate-50">
      <div className="manual-code-header flex items-center justify-between border-b border-border/80 bg-muted/70 px-3 py-1.5 text-xs text-muted-foreground dark:bg-slate-900 print:border-slate-300 print:bg-slate-100 print:text-slate-700">
        <span className="font-mono uppercase tracking-wider">
          {language || "text"}
        </span>
        <button
          type="button"
          data-print-hidden
          onClick={handleCopy}
          aria-label="复制代码片段"
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="text-emerald-700 dark:text-emerald-300">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[0.875rem] leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderSubHeading(
  headingLevel: 4 | 5 | 6,
  inlines: ManualInline[],
  keyPrefix: string,
): React.ReactNode {
  const Tag = (`h${headingLevel}` as const);
  return (
    <Tag className={SUB_HEADING_CLASSES[headingLevel]}>
      {renderInlineNodes(inlines, keyPrefix)}
    </Tag>
  );
}

/**
 * 可替换的纯 React JSX Markdown 正文渲染组件。
 *
 * 当前消费结构化的 `blocks` 数组（零第三方运行时依赖，禁止 `dangerouslySetInnerHTML`）；
 * `rawMarkdown` 参数专为后续切换第三方 Markdown 组件（如 react-markdown）预留，
 * 届时仅需替换本组件与 `src/lib/manual-markdown.ts`，`ManualReader` 外框无需修改。
 */
export function ManualMarkdownRenderer({
  blocks,
  rawMarkdown,
  className,
}: ManualMarkdownRendererProps) {
  // rawMarkdown reserved for future third-party Markdown renderer migration
  void rawMarkdown;

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={cn("space-y-4 text-base leading-7 text-foreground/90", className)}>
      {blocks.map((block, blockIndex) => {
        const keyPrefix = `block-${blockIndex}`;
        switch (block.type) {
          case "paragraph":
            return (
              <p key={keyPrefix} className="leading-7">
                {renderInlineNodes(block.inlines, keyPrefix)}
              </p>
            );

          case "heading":
            return (
              <React.Fragment key={keyPrefix}>
                {renderSubHeading(block.headingLevel, block.inlines, keyPrefix)}
              </React.Fragment>
            );

          case "list": {
            const ListTag = block.ordered ? "ol" : "ul";
            return (
              <ListTag
                key={keyPrefix}
                className={cn(
                  "space-y-2 pl-6 leading-7",
                  block.ordered ? "list-decimal" : "list-disc",
                )}
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`${keyPrefix}-item-${itemIdx}`} className="pl-1">
                    {renderInlineNodes(item, `${keyPrefix}-item-${itemIdx}`)}
                  </li>
                ))}
              </ListTag>
            );
          }

          case "table":
            return (
              <div
                key={keyPrefix}
                className="manual-avoid-break my-4 overflow-x-auto rounded-lg border border-border bg-card shadow-2xs"
              >
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-muted/60 text-foreground">
                    <tr>
                      {block.headers.map((headerCell, colIdx) => (
                        <th
                          key={`${keyPrefix}-th-${colIdx}`}
                          className="border-b border-border px-3.5 py-2.5 font-semibold whitespace-nowrap"
                        >
                          {renderInlineNodes(headerCell, `${keyPrefix}-th-${colIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {block.rows.map((row, rowIdx) => (
                      <tr
                        key={`${keyPrefix}-tr-${rowIdx}`}
                        className="transition-colors hover:bg-muted/30"
                      >
                        {row.map((cell, colIdx) => (
                          <td
                            key={`${keyPrefix}-td-${rowIdx}-${colIdx}`}
                            className="px-3.5 py-2.5 align-top leading-6"
                          >
                            {renderInlineNodes(cell, `${keyPrefix}-td-${rowIdx}-${colIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case "code":
            return (
              <CodeBlockCard
                key={keyPrefix}
                language={block.language}
                code={block.code}
              />
            );

          case "blockquote": {
            const toneConfig = BLOCKQUOTE_TONE_CONFIG[block.tone];
            const ToneIcon = toneConfig.Icon;
            return (
              <blockquote
                key={keyPrefix}
                data-manual-tone={block.tone}
                className={cn(
                  "manual-avoid-break my-4 flex gap-3 rounded-r-lg border-l-4 px-4 py-3 text-sm leading-7",
                  toneConfig.containerClass,
                )}
              >
                {ToneIcon && (
                  <ToneIcon
                    className="mt-1 h-4 w-4 shrink-0 opacity-85"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  {block.quoteBlocks.map((line, lineIdx) => (
                    <p key={`${keyPrefix}-q-${lineIdx}`} className="leading-7">
                      {renderInlineNodes(line, `${keyPrefix}-q-${lineIdx}`)}
                    </p>
                  ))}
                </div>
              </blockquote>
            );
          }

          case "hr":
            return <hr key={keyPrefix} className="my-8 border-border" />;
        }
      })}
    </div>
  );
}
