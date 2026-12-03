"use client";

import * as React from "react";
import * as ReactDOM from "react-dom";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import {
  autocompletion,
  closeCompletion,
  completionStatus,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import {
  foldAll,
  foldGutter,
  HighlightStyle,
  syntaxHighlighting,
  unfoldAll,
} from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  search,
  searchPanelOpen,
  SearchQuery,
  selectNextOccurrence,
  setSearchQuery,
} from "@codemirror/search";
import { Prec, RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useTheme } from "next-themes";
import { EditorFullscreenDialog } from "@/components/editor/editor-fullscreen-dialog";
import { EditorSearchPanel } from "@/components/editor/editor-search-panel";
import {
  EditorToolbar,
  type EditorToolbarMode,
  type EditorViewMode,
} from "@/components/editor/editor-toolbar";
import { MarkdownPreview } from "@/components/editor/markdown-preview";
import { useFontSize } from "@/components/font-size-provider";
import { Button } from "@/components/ui/button";
import {
  createJsonCompletionSource,
  createMarkdownSnippetCompletionSource,
  createPromptVariableCompletionSource,
} from "@/lib/editor/completion-sources";
import { formatJsonText, parseJsonDiagnostic } from "@/lib/editor/json-diagnostics";
import {
  applyMarkdownCommand,
  formatMarkdownWithPrettier,
  type MarkdownToolbarCommand,
} from "@/lib/editor/markdown-formatter";
import {
  mapPreviewScrollTopToSourceLine,
  mapProportionalScrollTop,
  mapSourceLineToPreviewScrollTop,
  normalizeScrollAnchors,
  type ScrollAnchor,
} from "@/lib/editor/scroll-sync";
import {
  scanTemplateVariables,
  type EditorVariableSpec,
} from "@/lib/editor/variable-highlight";
import { cn } from "@/lib/utils";

export type { EditorVariableSpec };

export interface CodeEditorHandle {
  insertAtCursor: (snippet: string) => void;
}

export type CodeEditorLanguage = "markdown" | "json" | "text";

export interface CodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  language?: CodeEditorLanguage;
  readOnly?: boolean;
  height?: string;
  minHeight?: string;
  maxHeight?: string;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  variables?: readonly EditorVariableSpec[];
  accent?: "stage1" | "stage2" | "default";
  toolbarMode?: EditorToolbarMode;
  title?: string;
  defaultViewMode?: EditorViewMode;
  enableFullscreen?: boolean;
  fillHeight?: boolean;
}

const lightSyntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.heading, color: "#1d4ed8", fontWeight: "600" },
    { tag: tags.strong, color: "#0f172a", fontWeight: "700" },
    { tag: tags.emphasis, color: "#334155", fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through", color: "#64748b" },
    { tag: tags.link, color: "#2563eb", textDecoration: "underline" },
    { tag: tags.url, color: "#0284c7" },
    { tag: tags.monospace, color: "#0f766e" },
    { tag: tags.quote, color: "#475569", fontStyle: "italic" },
    { tag: tags.list, color: "#2563eb" },
    { tag: tags.meta, color: "#64748b" },
    { tag: tags.contentSeparator, color: "#94a3b8" },
    { tag: tags.keyword, color: "#7c3aed" },
    { tag: tags.propertyName, color: "#0f766e" },
    { tag: tags.string, color: "#0369a1" },
    { tag: tags.number, color: "#b45309" },
    { tag: tags.bool, color: "#be123c" },
    { tag: tags.null, color: "#9333ea" },
    { tag: tags.punctuation, color: "#475569" },
    { tag: tags.brace, color: "#334155" },
    { tag: tags.squareBracket, color: "#334155" },
    { tag: tags.comment, color: "#64748b", fontStyle: "italic" },
  ]),
);

const darkSyntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.heading, color: "#93c5fd", fontWeight: "600" },
    { tag: tags.strong, color: "#f8fafc", fontWeight: "700" },
    { tag: tags.emphasis, color: "#cbd5e1", fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through", color: "#94a3b8" },
    { tag: tags.link, color: "#60a5fa", textDecoration: "underline" },
    { tag: tags.url, color: "#38bdf8" },
    { tag: tags.monospace, color: "#5eead4" },
    { tag: tags.quote, color: "#94a3b8", fontStyle: "italic" },
    { tag: tags.list, color: "#60a5fa" },
    { tag: tags.meta, color: "#94a3b8" },
    { tag: tags.contentSeparator, color: "#475569" },
    { tag: tags.keyword, color: "#c4b5fd" },
    { tag: tags.propertyName, color: "#5eead4" },
    { tag: tags.string, color: "#7dd3fc" },
    { tag: tags.number, color: "#fcd34d" },
    { tag: tags.bool, color: "#fda4af" },
    { tag: tags.null, color: "#d8b4fe" },
    { tag: tags.punctuation, color: "#94a3b8" },
    { tag: tags.brace, color: "#cbd5e1" },
    { tag: tags.squareBracket, color: "#cbd5e1" },
    { tag: tags.comment, color: "#94a3b8", fontStyle: "italic" },
  ]),
);

/**
 * Build a CodeMirror 6 theme aligned with the page light/dark palette, font variables, tooltips, and diagnostics.
 */
export function buildEditorTheme(isDark: boolean, readOnly: boolean) {
  const bg = readOnly
    ? isDark
      ? "#162033"
      : "#f1f5f9"
    : isDark
      ? "#0f172a"
      : "#f8fafc";
  const fg = isDark ? "#f1f5f9" : "#0f172a";
  const gutterBg = isDark ? "#0b1120" : "#f1f5f9";
  const gutterFg = isDark ? "#64748b" : "#94a3b8";
  const borderCol = isDark ? "#1e293b" : "#e2e8f0";
  const activeLine = isDark ? "rgba(59, 130, 246, 0.1)" : "rgba(37, 99, 235, 0.05)";
  const selectionBg = isDark ? "rgba(59, 130, 246, 0.28)" : "rgba(37, 99, 235, 0.16)";
  const cursorColor = isDark ? "#93c5fd" : "#2563eb";
  const bracketBg = isDark ? "rgba(59, 130, 246, 0.22)" : "rgba(37, 99, 235, 0.14)";
  const bracketOutline = isDark
    ? "1px solid rgba(147, 197, 253, 0.45)"
    : "1px solid rgba(37, 99, 235, 0.35)";
  const tooltipBg = isDark ? "#111827" : "#ffffff";
  const tooltipSelectedBg = isDark ? "#172554" : "#eff6ff";
  const tooltipSelectedFg = isDark ? "#bfdbfe" : "#1e40af";

  return EditorView.theme(
    {
      "&": {
        backgroundColor: bg,
        color: fg,
        fontSize: "var(--editor-font-size, 13px)",
        lineHeight: "1.6",
        colorScheme: isDark ? "dark" : "light",
      },
      ".cm-scroller": {
        colorScheme: isDark ? "dark" : "light",
      },
      ".cm-content": {
        fontFamily:
          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
        padding: "10px 8px",
        caretColor: cursorColor,
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: cursorColor,
      },
      ".cm-gutters": {
        backgroundColor: gutterBg,
        color: gutterFg,
        borderRight: `1px solid ${borderCol}`,
        fontSize: "var(--editor-gutter-size, 11px)",
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 4px",
        cursor: "pointer",
        color: gutterFg,
      },
      ".cm-foldPlaceholder": {
        backgroundColor: isDark ? "#1e293b" : "#e2e8f0",
        border: `1px solid ${borderCol}`,
        color: isDark ? "#94a3b8" : "#475569",
        borderRadius: "4px",
        padding: "0 4px",
        margin: "0 2px",
      },
      ".cm-activeLine": {
        backgroundColor: readOnly ? "transparent" : activeLine,
      },
      ".cm-activeLineGutter": {
        backgroundColor: readOnly ? "transparent" : activeLine,
        color: isDark ? "#e2e8f0" : "#334155",
      },
      "&.cm-focused": {
        outline: "none",
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
        backgroundColor: selectionBg,
      },
      ".cm-matchingBracket": {
        backgroundColor: bracketBg,
        outline: bracketOutline,
        color: "inherit",
      },
      ".cm-placeholder": {
        color: isDark ? "#64748b" : "#94a3b8",
      },
      ".cm-panels": {
        backgroundColor: isDark ? "#111827" : "#f8fafc",
        color: fg,
      },
      ".cm-panels.cm-panels-top": {
        borderBottom: `1px solid ${borderCol}`,
      },
      ".cm-panels.cm-panels-bottom": {
        borderTop: `1px solid ${borderCol}`,
      },
      ".cm-searchMatch": {
        backgroundColor: isDark ? "rgba(250, 204, 21, 0.22)" : "rgba(250, 204, 21, 0.35)",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: isDark ? "rgba(251, 146, 60, 0.36)" : "rgba(251, 146, 60, 0.45)",
      },
      ".cm-tooltip": {
        zIndex: "58",
        backgroundColor: tooltipBg,
        color: fg,
        border: `1px solid ${borderCol}`,
        borderRadius: "10px",
        boxShadow: isDark
          ? "0 10px 25px -5px rgba(0, 0, 0, 0.6)"
          : "0 10px 25px -5px rgba(15, 23, 42, 0.14)",
        fontSize: "var(--editor-font-size, 13px)",
        overflow: "hidden",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul": {
        fontFamily:
          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
        maxHeight: "220px",
        minWidth: "220px",
        padding: "4px",
      },
      ".cm-tooltip-autocomplete > ul > li": {
        borderRadius: "6px",
        padding: "4px 8px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: tooltipSelectedBg,
        color: tooltipSelectedFg,
      },
      ".cm-completionLabel": {
        fontWeight: "500",
      },
      ".cm-completionDetail": {
        fontSize: "0.85em",
        fontStyle: "normal",
        color: isDark ? "#94a3b8" : "#64748b",
        marginLeft: "8px",
      },
      ".cm-completionMatchedText": {
        textDecoration: "none",
        fontWeight: "700",
        color: isDark ? "#93c5fd" : "#2563eb",
      },
      ".cm-completionInfo": {
        padding: "6px 10px",
        fontSize: "12px",
        color: isDark ? "#cbd5e1" : "#334155",
      },
      ".cm-lintRange-error": {
        backgroundImage: "none",
        textDecoration: "underline wavy #ef4444",
        textUnderlineOffset: "3px",
      },
      ".cm-tooltip-lint": {
        padding: "6px 10px",
        fontSize: "12px",
      },
      ".cm-prompt-var-valid": {
        borderRadius: "4px",
        padding: "0 2px",
        fontWeight: "600",
        backgroundColor: isDark ? "rgba(59, 130, 246, 0.2)" : "rgba(37, 99, 235, 0.1)",
        color: isDark ? "#93c5fd" : "#1d4ed8",
      },
      ".cm-prompt-var-stage1": {
        borderRadius: "4px",
        padding: "0 2px",
        fontWeight: "600",
        backgroundColor: isDark ? "rgba(37, 99, 235, 0.24)" : "rgba(37, 99, 235, 0.11)",
        color: isDark ? "#93c5fd" : "#1d4ed8",
      },
      ".cm-prompt-var-stage2": {
        borderRadius: "4px",
        padding: "0 2px",
        fontWeight: "600",
        backgroundColor: isDark ? "rgba(20, 184, 166, 0.22)" : "rgba(13, 148, 136, 0.12)",
        color: isDark ? "#5eead4" : "#0f766e",
      },
      ".cm-prompt-var-unknown": {
        borderRadius: "4px",
        padding: "0 2px",
        backgroundColor: isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(245, 158, 11, 0.14)",
        color: isDark ? "#fcd34d" : "#b45309",
        textDecoration: "underline dashed currentColor",
        textUnderlineOffset: "3px",
      },
    },
    { dark: isDark },
  );
}

/**
 * Create a ViewPlugin extension that highlights `{{variable}}` tokens inside visible editor ranges.
 */
export function createPromptVariableHighlightExtension(
  variables?: readonly EditorVariableSpec[],
  accent: "stage1" | "stage2" | "default" = "default",
): Extension {
  if (!variables || variables.length === 0) {
    return [];
  }

  const allowedKeys = new Set(variables.map((v) => v.key));
  const labelMap = new Map(variables.map((v) => [v.key, v.label]));
  const validClass =
    accent === "stage1"
      ? "cm-prompt-var-stage1"
      : accent === "stage2"
        ? "cm-prompt-var-stage2"
        : "cm-prompt-var-valid";

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      buildDecorations(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;

        // Merge visible ranges on line boundaries so tokens are never split across chunks
        const mergedLines: Array<{ from: number; to: number }> = [];
        for (const range of view.visibleRanges) {
          const startLineFrom = doc.lineAt(range.from).from;
          const endLineTo = doc.lineAt(range.to).to;
          const prev = mergedLines[mergedLines.length - 1];
          if (prev && startLineFrom <= prev.to) {
            prev.to = Math.max(prev.to, endLineTo);
          } else {
            mergedLines.push({ from: startLineFrom, to: endLineTo });
          }
        }

        for (const span of mergedLines) {
          const slice = doc.sliceString(span.from, span.to);
          const matches = scanTemplateVariables(slice, allowedKeys);
          for (const m of matches) {
            const absFrom = span.from + m.from;
            const absTo = span.from + m.to;
            const mark =
              m.status === "valid"
                ? Decoration.mark({
                    class: validClass,
                    attributes: {
                      title: `模板变量：${labelMap.get(m.key) ?? m.key}`,
                    },
                  })
                : Decoration.mark({
                    class: "cm-prompt-var-unknown",
                    attributes: {
                      title: `未在当前可用变量中声明：{{${m.key}}}`,
                    },
                  });
            builder.add(absFrom, absTo, mark);
          }
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );
}

const SCROLL_SYNC_LOCK_MS = 100;
const SCROLL_SYNC_BOTTOM_EPSILON_PX = 2;

function collectPreviewAnchors(previewEl: HTMLElement): ScrollAnchor[] {
  const containerRect = previewEl.getBoundingClientRect();
  const nodes = previewEl.querySelectorAll<HTMLElement>("[data-source-line]");
  const raw: ScrollAnchor[] = [];
  for (const el of nodes) {
    const lineAttr = el.getAttribute("data-source-line");
    if (!lineAttr) continue;
    const sourceLine = Number(lineAttr);
    if (!Number.isFinite(sourceLine) || sourceLine < 1) continue;
    const elRect = el.getBoundingClientRect();
    const previewTop = Math.max(0, elRect.top - containerRect.top + previewEl.scrollTop);
    raw.push({ sourceLine, previewTop });
  }
  return normalizeScrollAnchors(raw);
}

function computePreviewTargetScrollTop(
  view: EditorView,
  previewEl: HTMLElement,
): number | null {
  if (previewEl.clientHeight <= 0) return null;
  const previewMaxScroll = Math.max(0, previewEl.scrollHeight - previewEl.clientHeight);
  if (previewMaxScroll <= 0) return null;

  const scrollDOM = view.scrollDOM;
  const editorMaxScroll = Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight);
  if (scrollDOM.scrollTop <= 0) {
    return 0;
  }
  if (
    editorMaxScroll > 0 &&
    scrollDOM.scrollTop + scrollDOM.clientHeight >=
      scrollDOM.scrollHeight - SCROLL_SYNC_BOTTOM_EPSILON_PX
  ) {
    return previewMaxScroll;
  }

  const totalLines = Math.max(1, view.state.doc.lines);
  if (totalLines <= 1) {
    return mapProportionalScrollTop(
      scrollDOM.scrollTop,
      editorMaxScroll,
      previewMaxScroll,
    );
  }
  const docY = Math.max(0, scrollDOM.scrollTop - view.documentPadding.top);
  const block = view.lineBlockAtHeight(docY);
  const clampedPos = Math.min(Math.max(0, block.from), view.state.doc.length);
  const line = view.state.doc.lineAt(clampedPos);
  const fraction =
    block.height > 0 ? Math.min(1, Math.max(0, (docY - block.top) / block.height)) : 0;
  const sourceLine = Math.min(totalLines, Math.max(1, line.number + fraction));
  const anchors = collectPreviewAnchors(previewEl);
  return mapSourceLineToPreviewScrollTop(sourceLine, totalLines, anchors, previewMaxScroll);
}

function computeEditorTargetScrollTop(
  view: EditorView,
  previewEl: HTMLElement,
): number | null {
  const scrollDOM = view.scrollDOM;
  if (scrollDOM.clientHeight <= 0) return null;
  const editorMaxScroll = Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight);
  if (editorMaxScroll <= 0) return null;

  const previewMaxScroll = Math.max(0, previewEl.scrollHeight - previewEl.clientHeight);
  if (previewEl.scrollTop <= 0) {
    return 0;
  }
  if (
    previewMaxScroll > 0 &&
    previewEl.scrollTop + previewEl.clientHeight >=
      previewEl.scrollHeight - SCROLL_SYNC_BOTTOM_EPSILON_PX
  ) {
    return editorMaxScroll;
  }

  const totalLines = Math.max(1, view.state.doc.lines);
  if (totalLines <= 1) {
    return mapProportionalScrollTop(
      previewEl.scrollTop,
      previewMaxScroll,
      editorMaxScroll,
    );
  }
  const anchors = collectPreviewAnchors(previewEl);
  const sourceLine = mapPreviewScrollTopToSourceLine(
    previewEl.scrollTop,
    previewMaxScroll,
    totalLines,
    anchors,
  );
  if (sourceLine <= 1) {
    return 0;
  }

  const floorLine = Math.min(totalLines, Math.max(1, Math.floor(sourceLine)));
  const fraction = Math.min(1, Math.max(0, sourceLine - floorLine));
  const line = view.state.doc.line(floorLine);
  const block = view.lineBlockAt(line.from);
  const rawTop = block.top + fraction * block.height + view.documentPadding.top;
  return Math.min(editorMaxScroll, Math.max(0, rawTop));
}

interface EditorSurfaceProps {
  value: string;
  onChange?: (val: string) => void;
  language: CodeEditorLanguage;
  readOnly: boolean;
  height?: string;
  minHeight: string;
  maxHeight: string;
  placeholder?: string;
  ariaLabel?: string;
  variables?: readonly EditorVariableSpec[];
  accent: "stage1" | "stage2" | "default";
  toolbarMode: EditorToolbarMode;
  enableFullscreen: boolean;
  isFullscreen: boolean;
  fillHeight: boolean;
  onToggleFullscreen: () => void;
  viewMode: EditorViewMode;
  onChangeViewMode: (mode: EditorViewMode) => void;
  isDark: boolean;
  fontSize: string;
  activeViewRef: React.MutableRefObject<EditorView | null>;
  onEditorReady?: (view: EditorView) => void;
}

function EditorSurface({
  value,
  onChange,
  language,
  readOnly,
  height,
  minHeight,
  maxHeight,
  placeholder,
  ariaLabel,
  variables,
  accent,
  toolbarMode,
  enableFullscreen,
  isFullscreen,
  fillHeight,
  onToggleFullscreen,
  viewMode,
  onChangeViewMode,
  isDark,
  fontSize,
  activeViewRef,
  onEditorReady,
}: EditorSurfaceProps) {
  const surfaceRef = React.useRef<HTMLDivElement | null>(null);
  const cmRef = React.useRef<ReactCodeMirrorRef | null>(null);
  const ownViewRef = React.useRef<EditorView | null>(null);
  const [editorView, setEditorView] = React.useState<EditorView | null>(null);
  const previewScrollRef = React.useRef<HTMLDivElement | null>(null);
  const activeScrollSourceRef = React.useRef<"editor" | "preview" | null>(null);
  const scrollLockTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = React.useRef<number | null>(null);
  const wasSplitActiveRef = React.useRef(false);
  const entrySyncSourceRef = React.useRef<"editor" | "preview">("editor");
  const mountedRef = React.useRef(true);
  const readOnlyRef = React.useRef(readOnly);
  readOnlyRef.current = readOnly;
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const onEditorReadyRef = React.useRef(onEditorReady);
  onEditorReadyRef.current = onEditorReady;

  const [searchPanel, setSearchPanel] = React.useState<{
    dom: HTMLElement;
    view: EditorView;
  } | null>(null);
  const [replaceExpanded, setReplaceExpanded] = React.useState(false);
  const [searchRevision, setSearchRevision] = React.useState(0);
  const [searchFocusSignal, setSearchFocusSignal] = React.useState(0);
  const [formatting, setFormatting] = React.useState(false);
  const [statusFeedback, setStatusFeedback] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const feedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSearchOpenRef = React.useRef<{ replace: boolean } | null>(null);

  const clearScrollSyncHandles = React.useCallback(() => {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    if (scrollLockTimerRef.current !== null) {
      clearTimeout(scrollLockTimerRef.current);
      scrollLockTimerRef.current = null;
    }
    activeScrollSourceRef.current = null;
  }, []);

  const acquireScrollLock = React.useCallback((source: "editor" | "preview") => {
    activeScrollSourceRef.current = source;
    if (scrollLockTimerRef.current !== null) {
      clearTimeout(scrollLockTimerRef.current);
    }
    scrollLockTimerRef.current = setTimeout(() => {
      if (activeScrollSourceRef.current === source) {
        activeScrollSourceRef.current = null;
      }
      scrollLockTimerRef.current = null;
    }, SCROLL_SYNC_LOCK_MS);
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearScrollSyncHandles();
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
      if (ownViewRef.current && activeViewRef.current === ownViewRef.current) {
        activeViewRef.current = null;
      }
      ownViewRef.current = null;
    };
  }, [activeViewRef, clearScrollSyncHandles]);

  React.useEffect(() => {
    cmRef.current?.view?.requestMeasure();
  }, [fontSize, viewMode, isFullscreen]);

  // Capture Escape at window level BEFORE Radix DismissableLayer's document-capture listener
  React.useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const root = surfaceRef.current;
      const target = event.target;
      if (!root || !(target instanceof Node) || !root.contains(target)) {
        return;
      }
      const view = cmRef.current?.view;
      if (!view || !view.dom.isConnected) {
        return;
      }
      if (completionStatus(view.state) !== null) {
        closeCompletion(view);
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        return;
      }
      if (searchPanelOpen(view.state)) {
        closeSearchPanel(view);
        setSearchPanel(null);
        view.focus();
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onWindowKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown, { capture: true });
    };
  }, []);

  const showFeedback = React.useCallback(
    (tone: "success" | "error", text: string) => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
      setStatusFeedback({ tone, text });
      feedbackTimerRef.current = setTimeout(() => {
        setStatusFeedback(null);
      }, 2500);
    },
    [],
  );

  const jsonDiagnostic = React.useMemo(
    () => (language === "json" ? parseJsonDiagnostic(value) : null),
    [language, value],
  );

  const openSearchWithSelection = React.useCallback(
    (view: EditorView, expandReplace: boolean) => {
      const prevQuery = getSearchQuery(view.state);
      const sel = view.state.selection.main;
      let nextSearch = prevQuery.search;
      if (!sel.empty) {
        const selected = view.state.sliceDoc(sel.from, sel.to);
        if (!selected.includes("\n") && selected.length <= 200) {
          nextSearch = selected;
        }
      }
      setReplaceExpanded(expandReplace && !readOnly);
      if (!searchPanelOpen(view.state)) {
        openSearchPanel(view);
      }
      view.dispatch({
        effects: setSearchQuery.of(
          new SearchQuery({
            search: nextSearch,
            replace: prevQuery.replace,
            caseSensitive: prevQuery.caseSensitive,
            wholeWord: prevQuery.wholeWord,
            regexp: prevQuery.regexp,
          }),
        ),
      });
      setSearchFocusSignal((n) => n + 1);
    },
    [readOnly],
  );

  const handleOpenSearchFromToolbar = React.useCallback(() => {
    if (language === "markdown" && viewMode === "preview") {
      pendingSearchOpenRef.current = { replace: false };
      onChangeViewMode("source");
      return;
    }
    const view = cmRef.current?.view;
    if (view) {
      openSearchWithSelection(view, false);
    }
  }, [language, viewMode, onChangeViewMode, openSearchWithSelection]);

  const handleJumpToJsonError = React.useCallback(() => {
    const view = cmRef.current?.view;
    if (!view || !jsonDiagnostic) return;
    const anchor = Math.max(0, Math.min(jsonDiagnostic.offset, view.state.doc.length));
    view.dispatch({
      selection: { anchor },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
    });
    view.focus();
  }, [jsonDiagnostic]);

  const handleMarkdownCommand = React.useCallback(
    (cmd: MarkdownToolbarCommand) => {
      const view = cmRef.current?.view;
      if (!view || readOnly) return;
      const sel = view.state.selection.main;
      const edit = applyMarkdownCommand(view.state.doc.toString(), sel.from, sel.to, cmd);
      view.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.insert },
        selection: { anchor: edit.selectionFrom, head: edit.selectionTo },
      });
      view.focus();
    },
    [readOnly],
  );

  const handleFormat = React.useCallback(async () => {
    const view = cmRef.current?.view;
    if (!view || readOnlyRef.current) return;
    const currentText = view.state.doc.toString();

    if (language === "json") {
      const res = formatJsonText(currentText);
      if (!res.ok) {
        showFeedback("error", `第 ${res.diagnostic.line} 行有语法错误`);
        const anchor = Math.max(0, Math.min(res.diagnostic.offset, view.state.doc.length));
        view.dispatch({
          selection: { anchor },
          effects: EditorView.scrollIntoView(anchor, { y: "center" }),
        });
        view.focus();
        return;
      }
      if (res.text !== currentText) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: res.text },
        });
        showFeedback("success", "已格式化");
      }
      view.focus();
      return;
    }

    if (language === "markdown") {
      if (formatting) return;
      setFormatting(true);
      try {
        const res = await formatMarkdownWithPrettier(currentText);
        if (!mountedRef.current) return;
        if (!res.ok) {
          showFeedback("error", res.message);
          return;
        }
        const activeView = cmRef.current?.view;
        if (
          readOnlyRef.current ||
          !activeView ||
          activeView !== view ||
          !activeView.dom.isConnected ||
          activeView.state.doc.toString() !== currentText
        ) {
          showFeedback("error", "文档已变更，已取消规范化");
          return;
        }
        if (res.changed) {
          activeView.dispatch({
            changes: { from: 0, to: activeView.state.doc.length, insert: res.text },
          });
          activeView.focus();
          showFeedback("success", "已规范化");
        } else {
          activeView.focus();
          showFeedback("success", "已符合规范");
        }
      } finally {
        if (mountedRef.current) {
          setFormatting(false);
        }
      }
    }
  }, [language, formatting, showFeedback]);

  const handleFormatRef = React.useRef(handleFormat);
  handleFormatRef.current = handleFormat;

  const handleMarkdownCmdRef = React.useRef(handleMarkdownCommand);
  handleMarkdownCmdRef.current = handleMarkdownCommand;

  const openSearchRef = React.useRef(openSearchWithSelection);
  openSearchRef.current = openSearchWithSelection;

  const editorTheme = React.useMemo(
    () => buildEditorTheme(isDark, readOnly),
    [isDark, readOnly],
  );

  const extensions = React.useMemo(() => {
    const exts: Extension[] = [
      EditorView.lineWrapping,
      isDark ? darkSyntax : lightSyntax,
      foldGutter({ openText: "▾", closedText: "▸" }),
      search({
        top: true,
        createPanel(view) {
          const dom = document.createElement("div");
          return {
            dom,
            mount() {
              setSearchPanel({ dom, view });
              setSearchFocusSignal((n) => n + 1);
            },
            update(update) {
              if (
                update.docChanged ||
                update.selectionSet ||
                update.transactions.some((tr) =>
                  tr.effects.some((e) => e.is(setSearchQuery)),
                )
              ) {
                setSearchRevision((n) => n + 1);
              }
            },
            destroy() {
              queueMicrotask(() => {
                setSearchPanel((prev) => (prev?.dom === dom ? null : prev));
              });
            },
          };
        },
      }),
      EditorView.domEventHandlers({
        keydown(event, view) {
          if (event.key === "Escape") {
            if (completionStatus(view.state) !== null) {
              closeCompletion(view);
              event.preventDefault();
              event.stopPropagation();
              return true;
            }
            if (searchPanelOpen(view.state)) {
              closeSearchPanel(view);
              event.preventDefault();
              event.stopPropagation();
              view.focus();
              return true;
            }
          }
          return false;
        },
      }),
      Prec.high(
        keymap.of([
          {
            key: "Mod-f",
            run(view) {
              openSearchRef.current(view, false);
              return true;
            },
          },
          {
            key: "Mod-h",
            run(view) {
              openSearchRef.current(view, true);
              return true;
            },
          },
          { key: "F3", run: findNext },
          { key: "Mod-g", run: findNext },
          { key: "Shift-F3", run: findPrevious },
          { key: "Shift-Mod-g", run: findPrevious },
          { key: "Mod-d", run: selectNextOccurrence },
          {
            key: "Shift-Alt-f",
            run() {
              if (readOnly) return false;
              void handleFormatRef.current();
              return true;
            },
          },
          {
            key: "Mod-b",
            run() {
              if (readOnly || language !== "markdown") return false;
              handleMarkdownCmdRef.current("bold");
              return true;
            },
          },
          {
            key: "Mod-i",
            run() {
              if (readOnly || language !== "markdown") return false;
              handleMarkdownCmdRef.current("italic");
              return true;
            },
          },
          {
            key: "Mod-`",
            run() {
              if (readOnly || language !== "markdown") return false;
              handleMarkdownCmdRef.current("code");
              return true;
            },
          },
        ]),
      ),
    ];

    if (language === "json") {
      exts.push(json());
      exts.push(lintGutter());
      exts.push(
        linter(
          (view): Diagnostic[] => {
            const diag = parseJsonDiagnostic(view.state.doc.toString());
            if (!diag) return [];
            const docLen = view.state.doc.length;
            const rawFrom = Math.max(0, Math.min(diag.offset, docLen));
            const from = docLen > 0 && rawFrom === docLen ? docLen - 1 : rawFrom;
            const to = Math.min(from + 1, docLen);
            return [{ from, to, severity: "error", message: diag.message }];
          },
          { delay: 300 },
        ),
      );
    } else if (language === "markdown") {
      exts.push(markdown());
    }

    if (!readOnly) {
      const completionSources: CompletionSource[] = [];
      if (variables && variables.length > 0) {
        completionSources.push(createPromptVariableCompletionSource(variables));
      }
      if (language === "markdown") {
        completionSources.push(createMarkdownSnippetCompletionSource());
      } else if (language === "json") {
        completionSources.push(createJsonCompletionSource());
      }
      if (completionSources.length > 0) {
        exts.push(
          autocompletion({
            override: completionSources,
            activateOnTyping: true,
            closeOnBlur: true,
          }),
        );
      }
    }

    if (variables && variables.length > 0) {
      exts.push(createPromptVariableHighlightExtension(variables, accent));
    }

    if (ariaLabel) {
      exts.push(EditorView.contentAttributes.of({ "aria-label": ariaLabel }));
    }

    return exts;
  }, [isDark, language, ariaLabel, readOnly, variables, accent]);

  const effectiveViewMode: EditorViewMode =
    language === "markdown" ? viewMode : "source";

  React.useEffect(() => {
    if (effectiveViewMode === "preview") {
      if (ownViewRef.current && activeViewRef.current === ownViewRef.current) {
        activeViewRef.current = null;
      }
      ownViewRef.current = null;
      setEditorView(null);
      setSearchPanel(null);
    }
  }, [effectiveViewMode, activeViewRef]);

  const applySyncToPassivePane = React.useCallback(
    (source: "editor" | "preview", view: EditorView, previewEl: HTMLElement) => {
      const targetTop =
        source === "editor"
          ? computePreviewTargetScrollTop(view, previewEl)
          : computeEditorTargetScrollTop(view, previewEl);
      if (targetTop === null) return;
      const passiveEl = source === "editor" ? previewEl : view.scrollDOM;
      if (Math.abs(passiveEl.scrollTop - targetTop) >= 0.5) {
        acquireScrollLock(source);
        passiveEl.scrollTop = targetTop;
      }
    },
    [acquireScrollLock],
  );

  const scheduleScrollSync = React.useCallback(
    (source: "editor" | "preview") => {
      if (effectiveViewMode !== "split" || !mountedRef.current) {
        return;
      }
      const opposite = source === "editor" ? "preview" : "editor";
      if (activeScrollSourceRef.current === opposite) {
        return;
      }
      const view = ownViewRef.current ?? cmRef.current?.view;
      const previewEl = previewScrollRef.current;
      if (!view || !previewEl || !view.dom.isConnected) {
        return;
      }
      acquireScrollLock(source);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (
          !mountedRef.current ||
          activeScrollSourceRef.current !== source ||
          !view.dom.isConnected
        ) {
          return;
        }
        const currentPreviewEl = previewScrollRef.current;
        if (!currentPreviewEl) return;
        applySyncToPassivePane(source, view, currentPreviewEl);
      });
    },
    [effectiveViewMode, acquireScrollLock, applySyncToPassivePane],
  );

  const handlePreviewScroll = React.useCallback(() => {
    scheduleScrollSync("preview");
  }, [scheduleScrollSync]);

  React.useEffect(() => {
    if (effectiveViewMode !== "split") {
      entrySyncSourceRef.current = effectiveViewMode === "preview" ? "preview" : "editor";
      wasSplitActiveRef.current = false;
      clearScrollSyncHandles();
      return;
    }

    if (!editorView || !editorView.dom.isConnected) {
      return;
    }

    const onEditorScroll = () => {
      scheduleScrollSync("editor");
    };

    const scrollDOM = editorView.scrollDOM;
    scrollDOM.addEventListener("scroll", onEditorScroll, { passive: true });

    if (!wasSplitActiveRef.current) {
      const entrySource = entrySyncSourceRef.current;
      const opposite = entrySource === "editor" ? "preview" : "editor";
      if (activeScrollSourceRef.current !== opposite) {
        if (scrollRafRef.current !== null) {
          cancelAnimationFrame(scrollRafRef.current);
        }
        scrollRafRef.current = requestAnimationFrame(() => {
          scrollRafRef.current = null;
          const previewEl = previewScrollRef.current;
          if (!mountedRef.current || !previewEl || !editorView.dom.isConnected) {
            return;
          }
          wasSplitActiveRef.current = true;
          if (activeScrollSourceRef.current === opposite) {
            return;
          }
          applySyncToPassivePane(entrySource, editorView, previewEl);
        });
      }
    }

    return () => {
      scrollDOM.removeEventListener("scroll", onEditorScroll);
      clearScrollSyncHandles();
    };
  }, [
    effectiveViewMode,
    editorView,
    applySyncToPassivePane,
    clearScrollSyncHandles,
    scheduleScrollSync,
  ]);

  const basicSetupOptions = React.useMemo(
    () => ({
      lineNumbers: true,
      foldGutter: false,
      foldKeymap: true,
      highlightActiveLine: !readOnly,
      highlightActiveLineGutter: !readOnly,
      bracketMatching: true,
      closeBrackets: true,
      closeBracketsKeymap: true,
      highlightSelectionMatches: true,
      syntaxHighlighting: false,
      autocompletion: false,
      completionKeymap: false,
      searchKeymap: false,
    }),
    [readOnly],
  );

  const handleCodeMirrorChange = React.useCallback((val: string) => {
    if (!readOnlyRef.current) {
      onChangeRef.current?.(val);
    }
  }, []);

  const fillInline = fillHeight && !isFullscreen;
  const codeMirrorHeight = isFullscreen ? "100%" : fillInline ? undefined : height;
  const codeMirrorMinHeight = isFullscreen ? "100%" : fillInline ? undefined : minHeight;
  const codeMirrorMaxHeight = isFullscreen ? "none" : fillInline ? undefined : maxHeight;

  return (
    <div
      ref={surfaceRef}
      onKeyDown={(e) => {
        if (
          effectiveViewMode === "preview" &&
          (e.metaKey || e.ctrlKey) &&
          e.key.toLowerCase() === "f"
        ) {
          e.preventDefault();
          e.stopPropagation();
          pendingSearchOpenRef.current = { replace: false };
          onChangeViewMode("source");
        }
      }}
      className={cn(
        "rounded-lg border border-border bg-card transition-colors focus-within:ring-2 focus-within:ring-ring",
        readOnly && "opacity-95",
        (isFullscreen || fillInline) && "flex min-h-0 flex-1 flex-col",
      )}
    >
      <EditorToolbar
        language={language}
        toolbarMode={toolbarMode}
        readOnly={readOnly}
        viewMode={effectiveViewMode}
        onChangeViewMode={onChangeViewMode}
        onMarkdownCommand={handleMarkdownCommand}
        onFormat={() => void handleFormat()}
        formatting={formatting}
        statusFeedback={statusFeedback}
        jsonDiagnostic={jsonDiagnostic}
        onJumpToJsonError={handleJumpToJsonError}
        onFoldAll={() => {
          const view = cmRef.current?.view;
          if (view) foldAll(view);
        }}
        onUnfoldAll={() => {
          const view = cmRef.current?.view;
          if (view) unfoldAll(view);
        }}
        onOpenSearch={handleOpenSearchFromToolbar}
        enableFullscreen={enableFullscreen}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
      />

      <div
        className={cn(
          effectiveViewMode === "split" &&
            "grid grid-cols-1 divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0",
          (isFullscreen || fillInline) && "min-h-0 flex-1",
          (isFullscreen || fillInline) &&
            effectiveViewMode !== "split" &&
            "flex flex-col",
          isFullscreen &&
            effectiveViewMode === "split" &&
            "md:grid-rows-[minmax(0,1fr)]",
          fillInline &&
            effectiveViewMode === "split" &&
            "lg:grid-rows-[minmax(0,1fr)]",
        )}
      >
        {effectiveViewMode !== "preview" && (
          <div
            className={cn(
              "min-w-0",
              toolbarMode === "none" ? "rounded-lg" : "rounded-b-lg",
              effectiveViewMode === "split" &&
                "rounded-b-none md:rounded-bl-lg md:rounded-br-none",
              isFullscreen && "min-h-0 flex-1 [&_.cm-editor]:h-full",
              fillInline &&
                "flex min-h-[220px] max-h-[460px] flex-1 flex-col lg:h-full lg:max-h-none lg:min-h-0 [&_.cm-theme]:flex [&_.cm-theme]:min-h-0 [&_.cm-theme]:flex-auto [&_.cm-theme]:flex-col lg:[&_.cm-theme]:h-full [&_.cm-editor]:min-h-0 [&_.cm-editor]:flex-auto lg:[&_.cm-editor]:h-full [&_.cm-scroller]:overflow-auto",
            )}
          >
            <CodeMirror
              ref={cmRef}
              value={value}
              onChange={handleCodeMirrorChange}
              onCreateEditor={(view) => {
                ownViewRef.current = view;
                activeViewRef.current = view;
                setEditorView(view);
                if (pendingSearchOpenRef.current) {
                  const pending = pendingSearchOpenRef.current;
                  pendingSearchOpenRef.current = null;
                  queueMicrotask(() => {
                    if (view.dom.isConnected) {
                      openSearchWithSelection(view, pending.replace);
                    }
                  });
                }
                onEditorReadyRef.current?.(view);
              }}
              theme={editorTheme}
              editable={!readOnly}
              readOnly={readOnly}
              height={codeMirrorHeight}
              minHeight={codeMirrorMinHeight}
              maxHeight={codeMirrorMaxHeight}
              placeholder={placeholder}
              extensions={extensions}
              basicSetup={basicSetupOptions}
            />
          </div>
        )}

        {effectiveViewMode !== "source" && (
          <div
            className={cn(
              "min-w-0",
              effectiveViewMode === "preview"
                ? toolbarMode === "none"
                  ? "overflow-hidden rounded-lg"
                  : "overflow-hidden rounded-b-lg"
                : "overflow-hidden rounded-b-lg md:rounded-bl-none md:rounded-br-lg",
              isFullscreen && "flex min-h-0 flex-1 flex-col",
              fillInline &&
                "flex min-h-[220px] max-h-[460px] flex-1 flex-col lg:h-full lg:max-h-none lg:min-h-0",
            )}
          >
            <MarkdownPreview
              value={value}
              variables={variables}
              accent={accent}
              height={isFullscreen ? "100%" : fillInline ? undefined : height}
              minHeight={isFullscreen ? "100%" : fillInline ? undefined : minHeight}
              maxHeight={isFullscreen ? "none" : fillInline ? undefined : maxHeight}
              fillHeight={fillInline}
              className={isFullscreen ? "h-full flex-1" : undefined}
              scrollContainerRef={previewScrollRef}
              onScroll={effectiveViewMode === "split" ? handlePreviewScroll : undefined}
            />
          </div>
        )}
      </div>

      {searchPanel &&
        ReactDOM.createPortal(
          <EditorSearchPanel
            view={searchPanel.view}
            readOnly={readOnly}
            replaceExpanded={replaceExpanded}
            onToggleReplace={setReplaceExpanded}
            focusSignal={searchFocusSignal}
            revision={searchRevision}
            onRequestClose={() => setSearchPanel(null)}
          />,
          searchPanel.dom,
        )}
    </div>
  );
}

export const CodeEditor = React.forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor(
    {
      value,
      onChange,
      language = "markdown",
      readOnly = false,
      height,
      minHeight = "140px",
      maxHeight = "340px",
      placeholder,
      className,
      ariaLabel,
      variables,
      accent = "default",
      toolbarMode = "full",
      title,
      defaultViewMode = "source",
      enableFullscreen = true,
      fillHeight = false,
    },
    ref,
  ) {
    const { resolvedTheme } = useTheme();
    const { fontSize } = useFontSize();
    const [mounted, setMounted] = React.useState(false);
    const [fullscreenOpen, setFullscreenOpen] = React.useState(false);
    const [inlineViewMode, setInlineViewMode] = React.useState<EditorViewMode>(
      language === "markdown" ? defaultViewMode : "source",
    );
    const [fullscreenViewMode, setFullscreenViewMode] = React.useState<EditorViewMode>(
      language === "markdown" ? "split" : "source",
    );

    const activeViewRef = React.useRef<EditorView | null>(null);
    const pendingInsertRef = React.useRef<string | null>(null);

    React.useEffect(() => {
      setMounted(true);
    }, []);

    React.useEffect(() => {
      if (language !== "markdown") {
        setInlineViewMode("source");
        setFullscreenViewMode("source");
      }
    }, [language]);

    const isDark = mounted && resolvedTheme === "dark";

    const performInsert = React.useCallback(
      (snippet: string) => {
        if (readOnly) return;
        const activeView = activeViewRef.current;
        if (activeView && activeView.dom.isConnected) {
          const sel = activeView.state.selection.main;
          activeView.dispatch({
            changes: { from: sel.from, to: sel.to, insert: snippet },
            selection: { anchor: sel.from + snippet.length },
          });
          activeView.focus();
          return;
        }

        const currentMode = fullscreenOpen ? fullscreenViewMode : inlineViewMode;
        if (language === "markdown" && currentMode === "preview") {
          pendingInsertRef.current = snippet;
          if (fullscreenOpen) {
            setFullscreenViewMode("source");
          } else {
            setInlineViewMode("source");
          }
          return;
        }

        if (onChange) {
          onChange(`${value}${value.endsWith("\n") || !value ? "" : "\n"}${snippet}`);
        }
      },
      [readOnly, fullscreenOpen, fullscreenViewMode, inlineViewMode, language, onChange, value],
    );

    const flushPendingInsert = React.useCallback((view: EditorView) => {
      const pending = pendingInsertRef.current;
      if (pending && view.dom.isConnected) {
        pendingInsertRef.current = null;
        queueMicrotask(() => {
          if (!view.dom.isConnected) return;
          const sel = view.state.selection.main;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: pending },
            selection: { anchor: sel.from + pending.length },
          });
          view.focus();
        });
      }
    }, []);

    React.useImperativeHandle(
      ref,
      () => ({
        insertAtCursor(snippet: string) {
          performInsert(snippet);
        },
      }),
      [performInsert],
    );

    const dialogTitle = title ?? ariaLabel ?? "编辑器";

    return (
      <div className={cn(fillHeight && "flex min-h-0 flex-1 flex-col", className)}>
        {fullscreenOpen ? (
          <div
            style={{ minHeight }}
            className={cn(
              "flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 p-4 text-xs text-muted-foreground",
              fillHeight && "flex-1",
            )}
          >
            <span>正在全屏编辑「{dialogTitle}」…</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFullscreenOpen(false)}
              className="h-7 px-2.5 text-xs"
            >
              返回原位视图
            </Button>
          </div>
        ) : (
          <EditorSurface
            value={value}
            onChange={onChange}
            language={language}
            readOnly={readOnly}
            height={height}
            minHeight={minHeight}
            maxHeight={maxHeight}
            placeholder={placeholder}
            ariaLabel={ariaLabel}
            variables={variables}
            accent={accent}
            toolbarMode={toolbarMode}
            enableFullscreen={enableFullscreen}
            isFullscreen={false}
            fillHeight={fillHeight}
            onToggleFullscreen={() => {
              if (language === "markdown") {
                setFullscreenViewMode(inlineViewMode === "preview" ? "preview" : "split");
              }
              setFullscreenOpen(true);
            }}
            viewMode={inlineViewMode}
            onChangeViewMode={setInlineViewMode}
            isDark={isDark}
            fontSize={fontSize}
            activeViewRef={activeViewRef}
            onEditorReady={flushPendingInsert}
          />
        )}

        {enableFullscreen && (
          <EditorFullscreenDialog
            open={fullscreenOpen}
            onOpenChange={setFullscreenOpen}
            title={dialogTitle}
            readOnly={readOnly}
            variables={variables}
            accent={accent}
            onInsertVariable={(key) => performInsert(`{{${key}}}`)}
          >
            <EditorSurface
              value={value}
              onChange={onChange}
              language={language}
              readOnly={readOnly}
              minHeight="100%"
              maxHeight="none"
              placeholder={placeholder}
              ariaLabel={ariaLabel}
              variables={variables}
              accent={accent}
              toolbarMode={toolbarMode === "none" ? "compact" : toolbarMode}
              enableFullscreen={true}
              isFullscreen={true}
              fillHeight={false}
              onToggleFullscreen={() => setFullscreenOpen(false)}
              viewMode={fullscreenViewMode}
              onChangeViewMode={setFullscreenViewMode}
              isDark={isDark}
              fontSize={fontSize}
              activeViewRef={activeViewRef}
              onEditorReady={flushPendingInsert}
            />
          </EditorFullscreenDialog>
        )}
      </div>
    );
  },
);
