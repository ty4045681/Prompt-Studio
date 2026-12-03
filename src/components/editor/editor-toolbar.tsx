"use client";

import * as React from "react";
import {
  AlertCircle,
  Bold,
  Check,
  Code,
  Code2,
  Columns2,
  Eye,
  FileCode2,
  FoldVertical,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Maximize2,
  Minimize2,
  Quote,
  Search,
  Sparkles,
  Table2,
  UnfoldVertical,
} from "lucide-react";
import type { JsonDiagnostic } from "@/lib/editor/json-diagnostics";
import type { MarkdownToolbarCommand } from "@/lib/editor/markdown-formatter";
import { cn } from "@/lib/utils";

export type EditorViewMode = "source" | "split" | "preview";
export type EditorToolbarMode = "full" | "compact" | "none";

export interface EditorToolbarProps {
  language: "markdown" | "json" | "text";
  toolbarMode: EditorToolbarMode;
  readOnly: boolean;
  viewMode: EditorViewMode;
  onChangeViewMode: (mode: EditorViewMode) => void;
  onMarkdownCommand: (cmd: MarkdownToolbarCommand) => void;
  onFormat: () => void;
  formatting: boolean;
  statusFeedback: { tone: "success" | "error"; text: string } | null;
  jsonDiagnostic: JsonDiagnostic | null;
  onJumpToJsonError: () => void;
  onFoldAll: () => void;
  onUnfoldAll: () => void;
  onOpenSearch: () => void;
  enableFullscreen: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

const MARKDOWN_FORMAT_BUTTONS: ReadonlyArray<{
  cmd: MarkdownToolbarCommand;
  label: string;
  shortcut?: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { cmd: "h1", label: "一级标题", Icon: Heading1 },
  { cmd: "h2", label: "二级标题", Icon: Heading2 },
  { cmd: "h3", label: "三级标题", Icon: Heading3 },
  { cmd: "bold", label: "加粗", shortcut: "Cmd/Ctrl+B", Icon: Bold },
  { cmd: "italic", label: "斜体", shortcut: "Cmd/Ctrl+I", Icon: Italic },
  { cmd: "code", label: "行内代码", shortcut: "Cmd/Ctrl+`", Icon: Code },
  { cmd: "codeblock", label: "代码块", Icon: FileCode2 },
  { cmd: "ul", label: "无序列表", Icon: List },
  { cmd: "ol", label: "有序列表", Icon: ListOrdered },
  { cmd: "quote", label: "引用", Icon: Quote },
  { cmd: "table", label: "插入表格", Icon: Table2 },
];

export function EditorToolbar({
  language,
  toolbarMode,
  readOnly,
  viewMode,
  onChangeViewMode,
  onMarkdownCommand,
  onFormat,
  formatting,
  statusFeedback,
  jsonDiagnostic,
  onJumpToJsonError,
  onFoldAll,
  onUnfoldAll,
  onOpenSearch,
  enableFullscreen,
  isFullscreen,
  onToggleFullscreen,
}: EditorToolbarProps) {
  if (toolbarMode === "none") {
    return null;
  }

  const isMarkdown = language === "markdown";
  const isJson = language === "json";
  const showRichMdButtons = isMarkdown && toolbarMode === "full" && !readOnly && viewMode !== "preview";

  return (
    <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-1.5 rounded-t-[calc(var(--radius)-1px)] border-b border-border bg-muted/40 px-2 py-1 text-xs">
      <div className="flex flex-wrap items-center gap-0.5">
        {showRichMdButtons && (
          <>
            {MARKDOWN_FORMAT_BUTTONS.map(({ cmd, label, shortcut, Icon }) => (
              <button
                key={cmd}
                type="button"
                aria-label={label}
                title={shortcut ? `${label} (${shortcut})` : label}
                onClick={() => onMarkdownCommand(cmd)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          </>
        )}

        {isMarkdown && !readOnly && (
          <button
            type="button"
            disabled={formatting || viewMode === "preview"}
            onClick={onFormat}
            title={
              viewMode === "preview"
                ? "请切回源码或分栏视图后规范化"
                : "使用 Prettier 规范化 Markdown 排版 (Shift+Alt+F)"
            }
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          >
            {formatting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            <span>{formatting ? "规范化中…" : "规范化"}</span>
          </button>
        )}

        {isJson && !readOnly && (
          <button
            type="button"
            onClick={onFormat}
            title="格式化 JSON 为 2 空格缩进 (Shift+Alt+F)"
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>格式化 JSON</span>
          </button>
        )}

        {isJson && (
          <>
            {!readOnly && (
              <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
            )}
            <button
              type="button"
              onClick={onFoldAll}
              aria-label="全部折叠"
              title="全部折叠"
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <FoldVertical className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onUnfoldAll}
              aria-label="全部展开"
              title="全部展开"
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <UnfoldVertical className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {statusFeedback && (
          <span
            className={cn(
              "ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium",
              statusFeedback.tone === "success"
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-destructive/15 text-destructive",
            )}
          >
            {statusFeedback.tone === "success" && <Check className="h-3 w-3" />}
            {statusFeedback.text}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {isJson &&
          (jsonDiagnostic ? (
            <button
              type="button"
              onClick={onJumpToJsonError}
              title={`${jsonDiagnostic.message}（点击跳转到第 ${jsonDiagnostic.line} 行）`}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-2 text-[11px] font-medium text-destructive transition-colors hover:bg-destructive/15"
            >
              <AlertCircle className="h-3 w-3 shrink-0" />
              <span className="tabular-nums">第 {jsonDiagnostic.line} 行有语法错误</span>
            </button>
          ) : (
            <span className="inline-flex h-6 items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <Check className="h-3 w-3 shrink-0" />
              <span>JSON 合法</span>
            </span>
          ))}

        {isMarkdown && (
          <div
            role="group"
            aria-label="编辑器视图模式"
            className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5"
          >
            {(
              [
                { mode: "source", label: "源码", Icon: Code },
                { mode: "split", label: "分栏", Icon: Columns2 },
                { mode: "preview", label: "预览", Icon: Eye },
              ] as const
            ).map(({ mode, label, Icon }) => {
              const active = viewMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeViewMode(mode)}
                  title={`切换为${label}视图`}
                  className={cn(
                    "inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors",
                    active
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="h-3 w-3" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={onOpenSearch}
          aria-label={readOnly ? "查找" : "查找与替换"}
          title={readOnly ? "查找 (Cmd/Ctrl+F)" : "查找与替换 (Cmd/Ctrl+F)"}
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Search className="h-3.5 w-3.5" />
        </button>

        {enableFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? "退出全屏" : "全屏编辑"}
            title={isFullscreen ? "退出全屏 (Esc)" : "全屏编辑"}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
