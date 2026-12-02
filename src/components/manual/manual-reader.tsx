"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Link2,
  ListTree,
  Printer,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { FontSizeToggle } from "@/components/font-size-toggle";
import {
  ManualMarkdownRenderer,
  copyTextToClipboard,
} from "@/components/manual/manual-markdown-renderer";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  resolveManualTargetAnchor,
  searchManualDocument,
  type ManualDocument,
  type ManualSearchMatch,
  type ManualSection,
} from "@/lib/manual-markdown";
import { cn } from "@/lib/utils";

export interface ManualReaderProps {
  document: ManualDocument | null;
  loadError?: string | null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) {
    return <>{text}</>;
  }

  const regex = new RegExp(`(${escapeRegExp(trimmed)})`, "gi");
  const parts = text.split(regex);
  const lowerTarget = trimmed.toLowerCase();

  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === lowerTarget ? (
          <mark
            key={index}
            className="rounded-xs bg-amber-200/80 px-0.5 font-medium text-foreground dark:bg-amber-500/35 dark:text-amber-100 print:bg-amber-200 print:text-slate-950"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={index}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

function SectionHeading({
  id,
  level,
  title,
  highlightQuery,
  copiedAnchorId,
  onCopyAnchor,
}: {
  id: string;
  level: 2 | 3;
  title: string;
  highlightQuery?: string;
  copiedAnchorId: string | null;
  onCopyAnchor: (anchorId: string) => void;
}) {
  const Tag = level === 2 ? "h2" : "h3";
  const isCopied = copiedAnchorId === id;

  return (
    <div
      className={cn(
        "group flex flex-wrap items-center gap-2",
        level === 2 && "border-b border-border pb-2.5",
      )}
    >
      <Tag
        id={id}
        className={cn(
          "scroll-mt-20 text-foreground",
          level === 2
            ? "text-2xl font-bold tracking-tight"
            : "text-lg font-semibold tracking-tight",
        )}
      >
        {highlightQuery ? (
          <HighlightText text={title} query={highlightQuery} />
        ) : (
          title
        )}
      </Tag>
      <button
        type="button"
        data-print-hidden
        onClick={() => onCopyAnchor(id)}
        aria-label={`复制「${title}」章节链接`}
        title="复制章节链接"
        className={cn(
          "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-normal transition-all focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isCopied
            ? "border-emerald-200 bg-emerald-50 text-emerald-700 opacity-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
            : "border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100",
        )}
      >
        {isCopied ? (
          <>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>已复制</span>
          </>
        ) : (
          <>
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>复制章节链接</span>
          </>
        )}
      </button>
    </div>
  );
}

function ManualTocList({
  sections,
  activeAnchorId,
  onSelectAnchor,
}: {
  sections: ManualSection[];
  activeAnchorId: string | null;
  onSelectAnchor: (anchorId: string) => void;
}) {
  return (
    <nav aria-label="手册章节目录" className="space-y-1">
      {sections.map((section) => {
        const isActiveParent = activeAnchorId === section.id;
        return (
          <div key={section.id} className="space-y-0.5">
            <button
              type="button"
              onClick={() => onSelectAnchor(section.id)}
              aria-current={isActiveParent ? "location" : undefined}
              className={cn(
                "w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-sm leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isActiveParent
                  ? "bg-accent font-semibold text-accent-foreground"
                  : "font-medium text-foreground/85 hover:bg-muted hover:text-foreground",
              )}
            >
              {section.title}
            </button>

            {section.children.length > 0 && (
              <div className="ml-2.5 space-y-0.5 border-l border-border pl-2.5">
                {section.children.map((child) => {
                  const isActiveChild = activeAnchorId === child.id;
                  return (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => onSelectAnchor(child.id)}
                      aria-current={isActiveChild ? "location" : undefined}
                      className={cn(
                        "w-full cursor-pointer rounded-md px-2 py-1 text-left text-xs leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isActiveChild
                          ? "bg-accent font-medium text-accent-foreground"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {child.title}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function SearchSnippetBanner({
  snippet,
  query,
}: {
  snippet: string;
  query: string;
}) {
  return (
    <div
      data-print-hidden
      className="rounded-lg border border-amber-200/80 bg-amber-50/60 px-3.5 py-2 text-xs leading-relaxed text-foreground/90 dark:border-amber-800/60 dark:bg-amber-950/25"
    >
      <span className="mr-1.5 font-semibold text-amber-800 dark:text-amber-300">
        命中片段：
      </span>
      <HighlightText text={snippet} query={query} />
    </div>
  );
}

interface GroupedSearchSection {
  section: ManualSection;
  parentMatch: ManualSearchMatch | null;
  childMatches: Array<{ child: ManualSection; match: ManualSearchMatch }>;
}

function groupSearchResults(
  manualDoc: ManualDocument,
  matches: ManualSearchMatch[],
): GroupedSearchSection[] {
  const matchById = new Map<string, ManualSearchMatch>();
  for (const match of matches) {
    matchById.set(match.sectionId, match);
  }

  const groups: GroupedSearchSection[] = [];
  for (const section of manualDoc.sections) {
    const parentMatch = matchById.get(section.id) ?? null;
    const childMatches: Array<{ child: ManualSection; match: ManualSearchMatch }> = [];
    for (const child of section.children) {
      const childMatch = matchById.get(child.id);
      if (childMatch) {
        childMatches.push({ child, match: childMatch });
      }
    }
    if (parentMatch || childMatches.length > 0) {
      groups.push({ section, parentMatch, childMatches });
    }
  }
  return groups;
}

export function ManualReader({
  document: manualDoc,
  loadError,
}: ManualReaderProps) {
  const [query, setQuery] = React.useState("");
  const [mobileTocOpen, setMobileTocOpen] = React.useState(false);
  const [copiedAnchorId, setCopiedAnchorId] = React.useState<string | null>(null);
  const [pendingScrollTarget, setPendingScrollTarget] = React.useState<string | null>(
    null,
  );

  const orderedAnchors = React.useMemo(() => {
    if (!manualDoc) return [];
    const ids: string[] = [];
    for (const section of manualDoc.sections) {
      ids.push(section.id);
      for (const child of section.children) {
        ids.push(child.id);
      }
    }
    return ids;
  }, [manualDoc]);

  const [activeAnchorId, setActiveAnchorId] = React.useState<string | null>(
    () => orderedAnchors[0] ?? null,
  );

  const hasActiveQueryRef = React.useRef(false);
  hasActiveQueryRef.current = Boolean(query.trim());

  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    setActiveAnchorId((prev) => {
      if (prev && orderedAnchors.includes(prev)) {
        return prev;
      }
      return orderedAnchors[0] ?? null;
    });
  }, [orderedAnchors]);

  const handleHashTarget = React.useCallback(
    (rawHash: string) => {
      if (!manualDoc) return;
      const resolved = resolveManualTargetAnchor(
        manualDoc,
        rawHash,
        hasActiveQueryRef.current,
      );
      if (!resolved.anchorId) return;

      setActiveAnchorId(resolved.anchorId);
      if (resolved.shouldClearSearch) {
        setQuery("");
      }
      setPendingScrollTarget(resolved.anchorId);
    },
    [manualDoc],
  );

  // Mount hash positioning & hashchange listener
  React.useEffect(() => {
    if (!manualDoc || typeof window === "undefined") return;

    if (window.location.hash) {
      handleHashTarget(window.location.hash);
    }

    const onHashChange = () => {
      handleHashTarget(window.location.hash);
    };

    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [manualDoc, handleHashTarget]);

  // Execute smooth scroll on the next animation frame once search filter is cleared
  React.useEffect(() => {
    if (
      !pendingScrollTarget ||
      query.trim().length > 0 ||
      typeof window === "undefined"
    ) {
      return;
    }

    const targetId = pendingScrollTarget;
    const rafId = window.requestAnimationFrame(() => {
      const targetEl = window.document.getElementById(targetId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth" });
        setActiveAnchorId(targetId);
      }
      setPendingScrollTarget(null);
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [pendingScrollTarget, query]);

  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery.length > 0;

  // ScrollSpy for full-document reading mode
  React.useEffect(() => {
    if (
      !manualDoc ||
      isSearching ||
      orderedAnchors.length === 0 ||
      typeof window === "undefined"
    ) {
      return;
    }

    let rafId = 0;

    const updateActiveFromScroll = () => {
      rafId = 0;
      const docEl = window.document.documentElement;
      const atBottom =
        window.innerHeight + window.scrollY >= docEl.scrollHeight - 24;
      if (atBottom) {
        setActiveAnchorId(orderedAnchors[orderedAnchors.length - 1] ?? null);
        return;
      }

      const thresholdPx = 112;
      let currentId = orderedAnchors[0] ?? null;
      for (const anchorId of orderedAnchors) {
        const el = window.document.getElementById(anchorId);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= thresholdPx) {
          currentId = anchorId;
        } else {
          break;
        }
      }
      setActiveAnchorId(currentId);
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateActiveFromScroll);
    };

    updateActiveFromScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [manualDoc, isSearching, orderedAnchors]);

  const searchMatches = React.useMemo(() => {
    if (!manualDoc || !isSearching) return [];
    return searchManualDocument(manualDoc, trimmedQuery);
  }, [manualDoc, isSearching, trimmedQuery]);

  const groupedSearchResults = React.useMemo(() => {
    if (!manualDoc || !isSearching || searchMatches.length === 0) return [];
    return groupSearchResults(manualDoc, searchMatches);
  }, [manualDoc, isSearching, searchMatches]);

  const handleSelectTocAnchor = React.useCallback(
    (anchorId: string) => {
      setMobileTocOpen(false);
      if (query.trim().length > 0) {
        setQuery("");
      }
      setActiveAnchorId(anchorId);
      if (typeof window !== "undefined") {
        const nextHash = `#${anchorId}`;
        if (window.location.hash !== nextHash) {
          window.history.replaceState(null, "", nextHash);
        }
      }
      setPendingScrollTarget(anchorId);
    },
    [query],
  );

  const handleCopyAnchor = React.useCallback(async (anchorId: string) => {
    if (typeof window === "undefined") return;
    const fullUrl = `${window.location.origin}${window.location.pathname}#${anchorId}`;
    const ok = await copyTextToClipboard(fullUrl);
    if (!ok) return;

    setCopiedAnchorId(anchorId);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedAnchorId(null);
      copyTimerRef.current = null;
    }, 1800);
  }, []);

  const handleArticleClick = React.useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || !href.startsWith("#")) return;

      event.preventDefault();
      if (typeof window !== "undefined" && window.location.hash !== href) {
        window.history.pushState(null, "", href);
      }
      handleHashTarget(href);
    },
    [handleHashTarget],
  );

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const docTitle = manualDoc?.title ?? "使用手册";
  const hasErrorState = Boolean(loadError) || !manualDoc;

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top sticky toolbar */}
      <header
        data-print-hidden
        className="sticky top-0 z-40 h-14 border-b border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85"
      >
        <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-9 shrink-0 gap-1.5 px-2.5"
            >
              <Link href="/">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>返回工作台</span>
              </Link>
            </Button>

            <div className="hidden min-w-0 items-center gap-2 md:flex">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <BookOpen className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                {docTitle}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {!hasErrorState && (
              <>
                <div className="relative w-36 sm:w-56 lg:w-64">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索手册关键词..."
                    aria-label="搜索手册内容"
                    className="h-9 pr-8 pl-8 text-xs sm:text-sm"
                  />
                  {query.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label="清空搜索"
                      className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handlePrint}
                  aria-label="导出 PDF / 打印"
                  title="导出 PDF / 打印"
                  className="h-9 gap-1.5 px-2.5"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden lg:inline">导出 PDF / 打印</span>
                </Button>
              </>
            )}

            <FontSizeToggle />
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main layout */}
      {hasErrorState ? (
        <main className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
          <div className="rounded-xl border border-border bg-card p-8 text-center shadow-xs">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-semibold text-foreground">
              暂时无法加载使用手册
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {loadError || "未能读取使用手册文档内容，请稍后重试或联系管理员确认文档文件是否就绪。"}
            </p>
            <div className="mt-6 flex justify-center">
              <Button asChild>
                <Link href="/">
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>返回工作台</span>
                </Link>
              </Button>
            </div>
          </div>
        </main>
      ) : (
        <div className="mx-auto max-w-[1360px] px-3 py-6 sm:px-6 lg:py-8">
          {/* Mobile collapsible TOC */}
          <div data-print-hidden className="mb-5 lg:hidden">
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
              <button
                type="button"
                onClick={() => setMobileTocOpen((prev) => !prev)}
                aria-expanded={mobileTocOpen}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/50"
              >
                <span className="flex items-center gap-2">
                  <ListTree className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>目录导航（{manualDoc.sections.length} 章）</span>
                </span>
                {mobileTocOpen ? (
                  <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                )}
              </button>
              {mobileTocOpen && (
                <div className="max-h-[60vh] overflow-y-auto border-t border-border p-3">
                  <ManualTocList
                    sections={manualDoc.sections}
                    activeAnchorId={activeAnchorId}
                    onSelectAnchor={handleSelectTocAnchor}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex items-start gap-8">
            {/* Desktop sticky sidebar TOC */}
            <aside
              data-print-hidden
              className="hidden w-[240px] shrink-0 lg:block"
            >
              <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-xl border border-border bg-card p-3 shadow-2xs">
                <div className="mb-2.5 flex items-center justify-between px-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  <span>目录导航</span>
                  <Badge variant="secondary" className="px-1.5 py-0 text-[11px] tabular-nums">
                    {manualDoc.sections.length} 章
                  </Badge>
                </div>
                <ManualTocList
                  sections={manualDoc.sections}
                  activeAnchorId={activeAnchorId}
                  onSelectAnchor={handleSelectTocAnchor}
                />
              </div>
            </aside>

            {/* Article body */}
            <main className="min-w-0 flex-1">
              <article
                onClick={handleArticleClick}
                className="rounded-xl border border-border bg-card px-5 py-6 shadow-2xs sm:px-8 sm:py-8"
              >
                {isSearching ? (
                  <div className="space-y-6">
                    <div
                      data-print-hidden
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium text-foreground">
                          关键词「{trimmedQuery}」搜索结果
                        </span>
                        <Badge variant="secondary" className="tabular-nums">
                          {searchMatches.length} 个匹配章节
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setQuery("")}
                        className="h-8 gap-1.5 px-2.5 text-xs"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>清空搜索</span>
                      </Button>
                    </div>

                    {searchMatches.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border bg-muted/20 px-6 py-12 text-center">
                        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
                          <SearchX className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <h2 className="text-base font-semibold text-foreground">
                          未找到与「{trimmedQuery}」相关的内容
                        </h2>
                        <p className="mt-1.5 text-sm text-muted-foreground">
                          可以尝试更换更简短的关键词，或直接点击左侧目录浏览完整章节。
                        </p>
                        <div className="mt-5 flex justify-center">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setQuery("")}
                          >
                            清空搜索条件
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-10">
                        {groupedSearchResults.map(
                          ({ section, parentMatch, childMatches }) => (
                            <section
                              key={section.id}
                              aria-labelledby={section.id}
                              className="space-y-5"
                            >
                              <SectionHeading
                                id={section.id}
                                level={2}
                                title={section.title}
                                highlightQuery={trimmedQuery}
                                copiedAnchorId={copiedAnchorId}
                                onCopyAnchor={handleCopyAnchor}
                              />

                              {parentMatch && (
                                <div className="space-y-4">
                                  <SearchSnippetBanner
                                    snippet={parentMatch.snippet}
                                    query={trimmedQuery}
                                  />
                                  <ManualMarkdownRenderer
                                    blocks={section.blocks}
                                    rawMarkdown={section.rawMarkdown}
                                  />
                                </div>
                              )}

                              {childMatches.map(({ child, match }) => (
                                <div
                                  key={child.id}
                                  className="space-y-4 pt-2"
                                >
                                  <SectionHeading
                                    id={child.id}
                                    level={3}
                                    title={child.title}
                                    highlightQuery={trimmedQuery}
                                    copiedAnchorId={copiedAnchorId}
                                    onCopyAnchor={handleCopyAnchor}
                                  />
                                  <SearchSnippetBanner
                                    snippet={match.snippet}
                                    query={trimmedQuery}
                                  />
                                  <ManualMarkdownRenderer
                                    blocks={child.blocks}
                                    rawMarkdown={child.rawMarkdown}
                                  />
                                </div>
                              ))}
                            </section>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-10">
                    <header className="space-y-5 border-b border-border pb-8">
                      <div className="space-y-2">
                        <Badge variant="info" data-print-hidden className="print:hidden">
                          操作指南与架构参考
                        </Badge>
                        <h1 className="text-3xl font-bold tracking-tight text-foreground">
                          {manualDoc.title}
                        </h1>
                      </div>
                      <ManualMarkdownRenderer
                        blocks={manualDoc.introBlocks}
                        rawMarkdown={manualDoc.introRawMarkdown}
                      />
                    </header>

                    <div className="space-y-12">
                      {manualDoc.sections.map((section) => (
                        <section
                          key={section.id}
                          aria-labelledby={section.id}
                          className="space-y-5"
                        >
                          <SectionHeading
                            id={section.id}
                            level={2}
                            title={section.title}
                            copiedAnchorId={copiedAnchorId}
                            onCopyAnchor={handleCopyAnchor}
                          />

                          <ManualMarkdownRenderer
                            blocks={section.blocks}
                            rawMarkdown={section.rawMarkdown}
                          />

                          {section.children.length > 0 && (
                            <div className="space-y-8 pt-2">
                              {section.children.map((child) => (
                                <div key={child.id} className="space-y-4">
                                  <SectionHeading
                                    id={child.id}
                                    level={3}
                                    title={child.title}
                                    copiedAnchorId={copiedAnchorId}
                                    onCopyAnchor={handleCopyAnchor}
                                  />
                                  <ManualMarkdownRenderer
                                    blocks={child.blocks}
                                    rawMarkdown={child.rawMarkdown}
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            </main>
          </div>
        </div>
      )}
    </div>
  );
}
