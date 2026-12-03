"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  createRemarkPromptVariablesPlugin,
  prepareMarkdownForPreview,
  sanitizePreviewUrl,
  type EditorVariableSpec,
} from "@/lib/editor/variable-highlight";
import { cn } from "@/lib/utils";

const InPreBlockContext = React.createContext(false);

export interface MarkdownPreviewProps {
  value: string;
  variables?: readonly EditorVariableSpec[];
  accent?: "stage1" | "stage2" | "default";
  height?: string;
  minHeight?: string;
  maxHeight?: string;
  fillHeight?: boolean;
  className?: string;
  scrollContainerRef?: React.Ref<HTMLDivElement>;
  onScroll?: React.UIEventHandler<HTMLDivElement>;
}

function getSourceLine(
  node?: { position?: { start?: { line?: number } } },
): number | undefined {
  const line = node?.position?.start?.line;
  return typeof line === "number" && Number.isFinite(line) && line >= 1 ? line : undefined;
}

export function MarkdownPreview({
  value,
  variables,
  accent = "default",
  height,
  minHeight,
  maxHeight,
  fillHeight = false,
  className,
  scrollContainerRef,
  onScroll,
}: MarkdownPreviewProps) {
  const deferredValue = React.useDeferredValue(value);
  const hasVariables = Boolean(variables && variables.length > 0);

  const prepared = React.useMemo(
    () =>
      hasVariables
        ? prepareMarkdownForPreview(deferredValue)
        : { markdown: deferredValue, sentinelPrefix: "", keys: [] as string[] },
    [deferredValue, hasVariables],
  );

  const remarkPlugins = React.useMemo(() => {
    if (!hasVariables || prepared.keys.length === 0) {
      return [remarkGfm];
    }
    return [
      remarkGfm,
      createRemarkPromptVariablesPlugin(prepared.sentinelPrefix, prepared.keys),
    ];
  }, [hasVariables, prepared.sentinelPrefix, prepared.keys]);

  const variableMap = React.useMemo(() => {
    if (!variables || variables.length === 0) return null;
    return new Map(variables.map((v) => [v.key, v.label]));
  }, [variables]);

  if (deferredValue.trim().length === 0) {
    return (
      <div
        ref={scrollContainerRef}
        onScroll={onScroll}
        tabIndex={0}
        style={fillHeight ? undefined : { height, minHeight, maxHeight }}
        className={cn(
          "flex items-center justify-center overflow-auto bg-[var(--editor-bg)] p-4 text-xs text-muted-foreground focus:outline-none",
          fillHeight && "min-h-0 flex-1 lg:h-full lg:max-h-none",
          className,
        )}
      >
        暂无内容可预览
      </div>
    );
  }

  return (
    <div
      ref={scrollContainerRef}
      onScroll={onScroll}
      tabIndex={0}
      style={
        fillHeight
          ? { fontSize: "var(--editor-font-size, 13px)" }
          : {
              height,
              minHeight,
              maxHeight,
              fontSize: "var(--editor-font-size, 13px)",
            }
      }
      className={cn(
        "overflow-auto bg-[var(--editor-bg)] px-4 py-3 leading-relaxed text-foreground focus:outline-none",
        fillHeight && "min-h-0 flex-1 lg:h-full lg:max-h-none",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        urlTransform={sanitizePreviewUrl}
        components={{
          h1: ({ node, children }) => (
            <h1
              data-source-line={getSourceLine(node)}
              className="mt-4 mb-2 border-b border-border pb-1.5 text-[1.25em] font-bold tracking-tight first:mt-0"
            >
              {children}
            </h1>
          ),
          h2: ({ node, children }) => (
            <h2
              data-source-line={getSourceLine(node)}
              className="mt-3.5 mb-1.5 text-[1.12em] font-semibold tracking-tight first:mt-0"
            >
              {children}
            </h2>
          ),
          h3: ({ node, children }) => (
            <h3
              data-source-line={getSourceLine(node)}
              className="mt-3 mb-1 text-[1.02em] font-semibold first:mt-0"
            >
              {children}
            </h3>
          ),
          h4: ({ node, children }) => (
            <h4
              data-source-line={getSourceLine(node)}
              className="mt-2.5 mb-1 text-[0.95em] font-semibold first:mt-0"
            >
              {children}
            </h4>
          ),
          p: ({ node, children }) => (
            <p
              data-source-line={getSourceLine(node)}
              className="my-2 whitespace-pre-wrap break-words first:mt-0 last:mb-0"
            >
              {children}
            </p>
          ),
          ul: ({ node, children }) => (
            <ul
              data-source-line={getSourceLine(node)}
              className="my-2 list-disc space-y-1 pl-5 first:mt-0 last:mb-0"
            >
              {children}
            </ul>
          ),
          ol: ({ node, children }) => (
            <ol
              data-source-line={getSourceLine(node)}
              className="my-2 list-decimal space-y-1 pl-5 first:mt-0 last:mb-0"
            >
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ node, children }) => (
            <blockquote
              data-source-line={getSourceLine(node)}
              className="my-2.5 rounded-r-md border-l-3 border-primary/50 bg-muted/45 px-3 py-1.5 text-muted-foreground"
            >
              {children}
            </blockquote>
          ),
          hr: ({ node }) => (
            <hr data-source-line={getSourceLine(node)} className="my-3 border-border" />
          ),
          table: ({ node, children }) => (
            <div
              data-source-line={getSourceLine(node)}
              className="my-2.5 overflow-x-auto rounded-lg border border-border"
            >
              <table className="w-full border-collapse text-left text-[0.92em]">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-muted/60 text-foreground">{children}</thead>
          ),
          th: ({ children }) => (
            <th className="border-b border-border px-2.5 py-1.5 font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-t border-border/70 px-2.5 py-1.5 align-top">
              {children}
            </td>
          ),
          a: ({ href, children }) => {
            if (!href) {
              return <span className="text-muted-foreground">{children}</span>;
            }
            const isExternal = /^https?:\/\//i.test(href);
            return (
              <a
                href={href}
                target={isExternal ? "_blank" : undefined}
                rel={isExternal ? "noopener noreferrer" : undefined}
                className="text-primary underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            );
          },
          pre: ({ node, children }) => (
            <InPreBlockContext.Provider value={true}>
              <pre
                data-source-line={getSourceLine(node)}
                className="my-2.5 overflow-x-auto rounded-lg border border-border bg-muted/65 p-3 font-mono text-[0.9em] leading-relaxed text-foreground"
              >
                {children}
              </pre>
            </InPreBlockContext.Provider>
          ),
          code: function PreviewCode({ className: codeClassName, children }) {
            const insidePre = React.useContext(InPreBlockContext);
            if (insidePre) {
              return <code className={cn("font-mono", codeClassName)}>{children}</code>;
            }
            return (
              <code className="rounded border border-border/70 bg-muted px-1.5 py-0.5 font-mono text-[0.88em] text-foreground">
                {children}
              </code>
            );
          },
          span: function PreviewSpan(spanProps) {
            const { children, node: _node, ...rest } = spanProps as React.HTMLAttributes<HTMLSpanElement> & {
              node?: unknown;
              "data-prompt-var"?: string;
            };
            const varKey = rest["data-prompt-var"];
            if (varKey !== undefined && hasVariables) {
              const isKnown = !variableMap || variableMap.has(varKey);
              const label = variableMap?.get(varKey);
              return (
                <span
                  data-prompt-var={varKey}
                  title={
                    isKnown
                      ? label
                        ? `模板变量：${label}`
                        : `模板变量：${varKey}`
                      : `未声明变量 {{${varKey}}}`
                  }
                  className={cn(
                    "mx-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[0.88em] font-medium",
                    !isKnown
                      ? "border-dashed border-amber-500/70 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : accent === "stage1"
                        ? "border-[var(--stage1-border)] bg-[var(--stage1-soft)] text-[var(--stage1-fg)]"
                        : accent === "stage2"
                          ? "border-[var(--stage2-border)] bg-[var(--stage2-soft)] text-[var(--stage2-fg)]"
                          : "border-primary/35 bg-primary/10 text-primary",
                  )}
                >
                  {children}
                </span>
              );
            }
            return <span {...rest}>{children}</span>;
          },
        }}
      >
        {prepared.markdown}
      </ReactMarkdown>
    </div>
  );
}
