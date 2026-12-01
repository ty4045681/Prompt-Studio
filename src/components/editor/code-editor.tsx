"use client";

import * as React from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useTheme } from "next-themes";
import { useFontSize } from "@/components/font-size-provider";
import { cn } from "@/lib/utils";

export interface CodeEditorHandle {
  insertAtCursor: (snippet: string) => void;
}

export type CodeEditorLanguage = "markdown" | "json" | "text";

interface CodeEditorProps {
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
 * Build a CodeMirror 6 theme aligned with the page light/dark palette and font variables.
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
  const activeLine = isDark ? "rgba(59, 130, 246, 0.1)" : "rgba(37, 99, 235, 0.05)";
  const selectionBg = isDark ? "rgba(59, 130, 246, 0.28)" : "rgba(37, 99, 235, 0.16)";
  const cursorColor = isDark ? "#93c5fd" : "#2563eb";
  const bracketBg = isDark ? "rgba(59, 130, 246, 0.22)" : "rgba(37, 99, 235, 0.14)";
  const bracketOutline = isDark ? "1px solid rgba(147, 197, 253, 0.45)" : "1px solid rgba(37, 99, 235, 0.35)";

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
        borderRight: isDark ? "1px solid #1e293b" : "1px solid #e2e8f0",
        fontSize: "var(--editor-gutter-size, 11px)",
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
        borderBottom: isDark ? "1px solid #1e293b" : "1px solid #e2e8f0",
      },
      ".cm-panels.cm-panels-bottom": {
        borderTop: isDark ? "1px solid #1e293b" : "1px solid #e2e8f0",
      },
      ".cm-searchMatch": {
        backgroundColor: isDark ? "rgba(250, 204, 21, 0.22)" : "rgba(250, 204, 21, 0.35)",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: isDark ? "rgba(251, 146, 60, 0.36)" : "rgba(251, 146, 60, 0.45)",
      },
    },
    { dark: isDark },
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
    },
    ref,
  ) {
    const cmRef = React.useRef<ReactCodeMirrorRef | null>(null);
    const { resolvedTheme } = useTheme();
    const { fontSize } = useFontSize();
    const [mounted, setMounted] = React.useState(false);

    React.useEffect(() => {
      setMounted(true);
    }, []);

    React.useEffect(() => {
      cmRef.current?.view?.requestMeasure();
    }, [fontSize]);

    const isDark = mounted && resolvedTheme === "dark";

    const editorTheme = React.useMemo(
      () => buildEditorTheme(isDark, readOnly),
      [isDark, readOnly],
    );

    React.useImperativeHandle(ref, () => ({
      insertAtCursor(snippet: string) {
        const view = cmRef.current?.view;
        if (view && !readOnly) {
          const sel = view.state.selection.main;
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: snippet },
            selection: { anchor: sel.from + snippet.length },
          });
          view.focus();
          return;
        }
        if (onChange && !readOnly) {
          onChange(`${value}${value.endsWith("\n") || !value ? "" : "\n"}${snippet}`);
        }
      },
    }));

    const extensions = React.useMemo(() => {
      const exts = [
        EditorView.lineWrapping,
        isDark ? darkSyntax : lightSyntax,
      ];
      if (language === "json") {
        exts.push(json());
      } else if (language === "markdown") {
        exts.push(markdown());
      }
      if (ariaLabel) {
        exts.push(EditorView.contentAttributes.of({ "aria-label": ariaLabel }));
      }
      return exts;
    }, [isDark, language, ariaLabel]);

    return (
      <div
        className={cn(
          "overflow-hidden rounded-lg border border-border transition-colors focus-within:ring-2 focus-within:ring-ring",
          readOnly && "opacity-90",
          className,
        )}
      >
        <CodeMirror
          ref={cmRef}
          value={value}
          onChange={(val) => onChange?.(val)}
          theme={editorTheme}
          editable={!readOnly}
          readOnly={readOnly}
          height={height}
          minHeight={minHeight}
          maxHeight={maxHeight}
          placeholder={placeholder}
          extensions={extensions}
          basicSetup={{
            lineNumbers: true,
            foldGutter: false,
            highlightActiveLine: !readOnly,
            highlightActiveLineGutter: !readOnly,
            bracketMatching: true,
            syntaxHighlighting: false,
            autocompletion: false,
          }}
        />
      </div>
    );
  },
);
