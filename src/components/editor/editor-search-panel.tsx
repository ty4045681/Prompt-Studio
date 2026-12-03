"use client";

import * as React from "react";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Replace,
  ReplaceAll,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const SEARCH_MATCH_COUNT_LIMIT = 5000;

export interface SearchMatchCounts {
  total: number;
  capped: boolean;
  activeIndex: number;
}

/**
 * Count search matches in the document up to `limit` and locate the 1-based index of the current selection.
 */
export function countSearchMatches(
  state: EditorState,
  query: SearchQuery,
  limit = SEARCH_MATCH_COUNT_LIMIT,
): SearchMatchCounts {
  if (!query.search || !query.valid) {
    return { total: 0, capped: false, activeIndex: 0 };
  }

  const sel = state.selection.main;
  const cursor = query.getCursor(state);
  let total = 0;
  let activeIndex = 0;
  let capped = false;

  try {
    let step = cursor.next();
    while (!step.done) {
      if (total >= limit) {
        capped = true;
        break;
      }
      total += 1;
      const { from, to } = step.value;
      if (
        activeIndex === 0 &&
        ((from === sel.from && to === sel.to) ||
          (sel.from >= from && sel.to <= to))
      ) {
        activeIndex = total;
      }
      step = cursor.next();
    }
  } catch {
    return { total: 0, capped: false, activeIndex: 0 };
  }

  return { total, capped, activeIndex };
}

export interface EditorSearchPanelProps {
  view: EditorView;
  readOnly: boolean;
  replaceExpanded: boolean;
  onToggleReplace: (open: boolean) => void;
  focusSignal: number;
  revision: number;
  onRequestClose: () => void;
}

export function EditorSearchPanel({
  view,
  readOnly,
  replaceExpanded,
  onToggleReplace,
  focusSignal,
  revision,
  onRequestClose,
}: EditorSearchPanelProps) {
  const initialQuery = getSearchQuery(view.state);
  const [searchText, setSearchText] = React.useState(initialQuery.search);
  const [replaceText, setReplaceText] = React.useState(initialQuery.replace);
  const [caseSensitive, setCaseSensitive] = React.useState(
    initialQuery.caseSensitive,
  );
  const [wholeWord, setWholeWord] = React.useState(initialQuery.wholeWord);
  const [regexp, setRegexp] = React.useState(initialQuery.regexp);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const replaceInputRef = React.useRef<HTMLInputElement | null>(null);

  // Sync external pre-filled SearchQuery and focus/select ONLY on explicit open/refocus signal
  React.useEffect(() => {
    const q = getSearchQuery(view.state);
    setSearchText(q.search);
    setReplaceText(q.replace);
    setCaseSensitive(q.caseSensitive);
    setWholeWord(q.wholeWord);
    setRegexp(q.regexp);

    const el = searchInputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [view, focusSignal]);

  const commitQuery = React.useCallback(
    (next: {
      search: string;
      replace: string;
      caseSensitive: boolean;
      wholeWord: boolean;
      regexp: boolean;
    }) => {
      const nextQuery = new SearchQuery({
        search: next.search,
        replace: next.replace,
        caseSensitive: next.caseSensitive,
        wholeWord: next.wholeWord,
        regexp: next.regexp,
      });
      view.dispatch({ effects: setSearchQuery.of(nextQuery) });
    },
    [view],
  );

  const currentQuery = React.useMemo(
    () =>
      new SearchQuery({
        search: searchText,
        replace: replaceText,
        caseSensitive,
        wholeWord,
        regexp,
      }),
    [searchText, replaceText, caseSensitive, wholeWord, regexp],
  );

  const invalidRegex = regexp && searchText.length > 0 && !currentQuery.valid;

  // Recompute match counts whenever query or view document/selection revision updates
  const counts = React.useMemo(
    () => countSearchMatches(view.state, currentQuery),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view.state, currentQuery, revision],
  );

  const handleClose = React.useCallback(() => {
    closeSearchPanel(view);
    onRequestClose();
    view.focus();
  }, [view, onRequestClose]);

  const handlePanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      handleClose();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const lowerKey = e.key.toLowerCase();
    if (mod && lowerKey === "f") {
      e.preventDefault();
      e.stopPropagation();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
      return;
    }
    if (mod && lowerKey === "h") {
      e.preventDefault();
      e.stopPropagation();
      if (!readOnly) {
        onToggleReplace(true);
        queueMicrotask(() => {
          replaceInputRef.current?.focus();
          replaceInputRef.current?.select();
        });
      }
      return;
    }
    if (e.key === "F3" || (mod && lowerKey === "g")) {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        findPrevious(view);
      } else {
        findNext(view);
      }
    }
  };

  return (
    <div
      data-editor-search-panel="true"
      onKeyDown={handlePanelKeyDown}
      className="flex flex-col gap-1.5 border-b border-border bg-card/95 px-2.5 py-1.5 text-xs text-card-foreground shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {!readOnly && (
          <button
            type="button"
            onClick={() => onToggleReplace(!replaceExpanded)}
            aria-label={replaceExpanded ? "收起替换栏" : "展开替换栏"}
            title={replaceExpanded ? "收起替换栏" : "展开替换栏 (Cmd/Ctrl+H)"}
            className="flex h-6 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {replaceExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
        )}

        <div className="relative flex min-w-[160px] flex-1 items-center">
          <input
            ref={searchInputRef}
            type="text"
            value={searchText}
            placeholder="查找内容…"
            aria-label="查找内容"
            {...({ "main-field": "true" } as Record<string, string>)}
            onChange={(e) => {
              const val = e.target.value;
              setSearchText(val);
              commitQuery({
                search: val,
                replace: replaceText,
                caseSensitive,
                wholeWord,
                regexp,
              });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.shiftKey) {
                  findPrevious(view);
                } else {
                  findNext(view);
                }
              }
            }}
            className={cn(
              "h-7 w-full rounded-md border bg-background px-2 pr-14 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              invalidRegex
                ? "border-destructive ring-1 ring-destructive/40"
                : "border-input",
            )}
          />
          <span
            className={cn(
              "pointer-events-none absolute right-2 font-mono text-[10px] tabular-nums",
              invalidRegex
                ? "text-destructive"
                : counts.total > 0
                  ? "text-muted-foreground"
                  : "text-muted-foreground/70",
            )}
          >
            {invalidRegex
              ? "正则无效"
              : searchText.length === 0
                ? ""
                : counts.total === 0
                  ? "无匹配"
                  : `${counts.activeIndex || 0}/${counts.total}${counts.capped ? "+" : ""}`}
          </span>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-pressed={caseSensitive}
            title="区分大小写"
            onClick={() => {
              const next = !caseSensitive;
              setCaseSensitive(next);
              commitQuery({
                search: searchText,
                replace: replaceText,
                caseSensitive: next,
                wholeWord,
                regexp,
              });
            }}
            className={cn(
              "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border font-mono text-[11px] font-semibold transition-colors",
              caseSensitive
                ? "border-primary/50 bg-primary/15 text-primary"
                : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            Aa
          </button>

          <button
            type="button"
            aria-pressed={wholeWord}
            title="全词匹配"
            onClick={() => {
              const next = !wholeWord;
              setWholeWord(next);
              commitQuery({
                search: searchText,
                replace: replaceText,
                caseSensitive,
                wholeWord: next,
                regexp,
              });
            }}
            className={cn(
              "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border font-mono text-[11px] font-semibold transition-colors",
              wholeWord
                ? "border-primary/50 bg-primary/15 text-primary"
                : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            ab
          </button>

          <button
            type="button"
            aria-pressed={regexp}
            title="使用正则表达式"
            onClick={() => {
              const next = !regexp;
              setRegexp(next);
              commitQuery({
                search: searchText,
                replace: replaceText,
                caseSensitive,
                wholeWord,
                regexp: next,
              });
            }}
            className={cn(
              "flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border font-mono text-[11px] font-semibold transition-colors",
              regexp
                ? "border-primary/50 bg-primary/15 text-primary"
                : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            .*
          </button>
        </div>

        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="上一个匹配"
            title="上一个匹配 (Shift+Enter)"
            onClick={() => findPrevious(view)}
            disabled={counts.total === 0}
            className="h-7 w-7 p-0"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="下一个匹配"
            title="下一个匹配 (Enter)"
            onClick={() => findNext(view)}
            disabled={counts.total === 0}
            className="h-7 w-7 p-0"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="关闭查找面板"
            title="关闭 (Esc)"
            onClick={handleClose}
            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {!readOnly && replaceExpanded && (
        <div className="flex flex-wrap items-center gap-1.5 pl-6">
          <input
            ref={replaceInputRef}
            type="text"
            value={replaceText}
            placeholder="替换为…"
            aria-label="替换为"
            onChange={(e) => {
              const val = e.target.value;
              setReplaceText(val);
              commitQuery({
                search: searchText,
                replace: val,
                caseSensitive,
                wholeWord,
                regexp,
              });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                replaceNext(view);
              }
            }}
            className="h-7 min-w-[160px] flex-1 rounded-md border border-input bg-background px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => replaceNext(view)}
            disabled={counts.total === 0}
            title="替换当前匹配"
            className="h-7 gap-1 px-2 text-[11px]"
          >
            <Replace className="h-3 w-3" />
            替换
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => replaceAll(view)}
            disabled={counts.total === 0}
            title="替换全部匹配"
            className="h-7 gap-1 px-2 text-[11px]"
          >
            <ReplaceAll className="h-3 w-3" />
            全部替换
          </Button>
        </div>
      )}
    </div>
  );
}
