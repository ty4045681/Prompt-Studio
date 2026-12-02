"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Columns2,
  Compass,
  GitBranch,
  Info,
  KeyRound,
  ListOrdered,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getGuideHref } from "@/lib/help-topics";
import {
  ONBOARDING_TOUR_STEPS,
  TOUR_CHAPTERS,
  getTourChapterProgress,
  type TourRuntimeContext,
  type TourStepDefinition,
} from "@/lib/onboarding-tour";
import {
  DEFAULT_STICKY_HEADER_HEIGHT,
  clampSpotlightRect,
  computeScrollTopForTarget,
  computeTourPopoverPosition,
  type ComputedPopoverLayout,
  type SpotlightFrame,
} from "@/lib/tour-positioning";
import { cn } from "@/lib/utils";

export interface OnboardingTourOverlayProps {
  open: boolean;
  stepIndex: number;
  context: TourRuntimeContext;
  onStepIndexChange: (nextIndex: number) => void;
  onPrepareStep: (step: TourStepDefinition) => void;
  onComplete: () => void;
  onDismiss: () => void;
  onQuickOpenProviders: () => void;
  onQuickCreateBranch: () => void;
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

function getStickyHeaderHeight(): number {
  if (typeof document === "undefined") return DEFAULT_STICKY_HEADER_HEIGHT;
  const header = document.querySelector<HTMLElement>("header");
  if (!header) return DEFAULT_STICKY_HEADER_HEIGHT;
  const h = Math.ceil(header.getBoundingClientRect().height);
  return h > 0 ? h : DEFAULT_STICKY_HEADER_HEIGHT;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  '[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("aria-hidden") && el.offsetParent !== null,
  );
}

export function OnboardingTourOverlay({
  open,
  stepIndex,
  context,
  onStepIndexChange,
  onPrepareStep,
  onComplete,
  onDismiss,
  onQuickOpenProviders,
  onQuickCreateBranch,
}: OnboardingTourOverlayProps) {
  const [mounted, setMounted] = React.useState(false);
  const [layoutReady, setLayoutReady] = React.useState(false);
  const [directoryOpen, setDirectoryOpen] = React.useState(false);
  const [spotlight, setSpotlight] = React.useState<SpotlightFrame | null>(null);
  const [popoverLayout, setPopoverLayout] = React.useState<ComputedPopoverLayout>({
    top: 80,
    left: 24,
    placement: "center",
    isDockedFallback: false,
  });

  const maskId = React.useId().replace(/:/g, "");
  const titleId = React.useId();
  const descId = React.useId();

  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const lastScrolledStepIdRef = React.useRef<string | null>(null);

  const clampedIndex = Math.max(
    0,
    Math.min(stepIndex, ONBOARDING_TOUR_STEPS.length - 1),
  );
  const step = ONBOARDING_TOUR_STEPS[clampedIndex];
  const isFirstStep = clampedIndex === 0;
  const isLastStep = clampedIndex === ONBOARDING_TOUR_STEPS.length - 1;
  const isWideCard = step.id === "welcome" || step.id === "complete";
  const chapterProgress = React.useMemo(
    () => getTourChapterProgress(clampedIndex),
    [clampedIndex],
  );
  const currentChapterLabel =
    TOUR_CHAPTERS.find((c) => c.id === step.chapter)?.label ?? "新手引导";
  const contextualTip = step.getContextualTip ? step.getContextualTip(context) : null;

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    if (!open) {
      setLayoutReady(false);
      setDirectoryOpen(false);
      lastScrolledStepIdRef.current = null;
    }
  }, [open]);

  // Trigger prerequisite UI preparation (e.g. expanding collapsed panels)
  React.useEffect(() => {
    if (!open) return;
    onPrepareStep(step);
  }, [open, step, onPrepareStep]);

  // Focus card when tour opens
  React.useEffect(() => {
    if (!open || !mounted) return;
    const raf = window.requestAnimationFrame(() => {
      cardRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, mounted]);

  // Measure target anchor & update spotlight + popover coordinates before paint
  useIsomorphicLayoutEffect(() => {
    if (!open || !mounted) return;

    let cancelled = false;
    let rafHandle: number | null = null;
    let scrollSettleTimer: number | null = null;
    let retryFrames = 0;
    let resizeObserver: ResizeObserver | null = null;
    let observedTarget: HTMLElement | null = null;

    const findTarget = (): HTMLElement | null => {
      if (!step.targetTourId) return null;
      return document.querySelector<HTMLElement>(`[data-tour="${step.targetTourId}"]`);
    };

    const measureAndLayout = () => {
      if (cancelled) return;
      const viewport = {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      const stickyHeaderHeight = getStickyHeaderHeight();
      const cardEl = cardRef.current;
      const fallbackWidth = Math.min(isWideCard ? 540 : 420, Math.max(280, viewport.width - 32));
      const popoverSize = cardEl
        ? {
            width: cardEl.offsetWidth || fallbackWidth,
            height: cardEl.offsetHeight || 340,
          }
        : { width: fallbackWidth, height: 340 };

      const targetEl = findTarget();

      if (step.targetTourId && !targetEl) {
        if (retryFrames < 12) {
          retryFrames += 1;
          rafHandle = window.requestAnimationFrame(measureAndLayout);
        } else {
          setSpotlight(null);
          setPopoverLayout(
            computeTourPopoverPosition(null, popoverSize, viewport, "center"),
          );
          setLayoutReady(true);
        }
        return;
      }

      if (targetEl && observedTarget !== targetEl) {
        resizeObserver?.disconnect();
        observedTarget = targetEl;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            if (rafHandle !== null) window.cancelAnimationFrame(rafHandle);
            rafHandle = window.requestAnimationFrame(measureAndLayout);
          });
          resizeObserver.observe(targetEl);
          if (cardEl) resizeObserver.observe(cardEl);
        }
      }

      if (targetEl) {
        const rawRect = targetEl.getBoundingClientRect();
        if (step.isStickyHeaderTarget) {
          lastScrolledStepIdRef.current = step.id;
        } else if (lastScrolledStepIdRef.current !== step.id) {
          lastScrolledStepIdRef.current = step.id;
          if (rawRect.width > 0 && rawRect.height > 0) {
            const scrollTop = computeScrollTopForTarget(
              rawRect,
              window.scrollY,
              viewport.height,
              stickyHeaderHeight,
            );
            if (scrollTop !== null) {
              const prefersReducedMotion =
                typeof window.matchMedia === "function" &&
                window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              window.scrollTo({
                top: scrollTop,
                behavior: prefersReducedMotion ? "auto" : "smooth",
              });
              if (scrollSettleTimer !== null) window.clearTimeout(scrollSettleTimer);
              scrollSettleTimer = window.setTimeout(scheduleMeasure, 380);
            }
          }
        }

        const nextSpotlight = clampSpotlightRect(rawRect, viewport, {
          padding: step.isStickyHeaderTarget ? 5 : 8,
          stickyHeaderHeight,
          isStickyHeaderTarget: Boolean(step.isStickyHeaderTarget),
          radius: step.isStickyHeaderTarget ? 10 : 14,
        });
        setSpotlight(nextSpotlight);
        setPopoverLayout(
          computeTourPopoverPosition(
            nextSpotlight,
            popoverSize,
            viewport,
            step.preferredPlacement,
          ),
        );
        setLayoutReady(true);
      } else {
        lastScrolledStepIdRef.current = step.id;
        setSpotlight(null);
        setPopoverLayout(
          computeTourPopoverPosition(null, popoverSize, viewport, "center"),
        );
        setLayoutReady(true);
      }
    };

    const scheduleMeasure = () => {
      if (rafHandle !== null) window.cancelAnimationFrame(rafHandle);
      rafHandle = window.requestAnimationFrame(measureAndLayout);
    };

    const handleScroll = (e: Event) => {
      if (e.target instanceof Node && cardRef.current?.contains(e.target)) {
        return;
      }
      scheduleMeasure();
    };

    measureAndLayout();

    if (typeof ResizeObserver !== "undefined" && cardRef.current && !resizeObserver) {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(cardRef.current);
    }

    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });

    return () => {
      cancelled = true;
      if (rafHandle !== null) window.cancelAnimationFrame(rafHandle);
      if (scrollSettleTimer !== null) window.clearTimeout(scrollSettleTimer);
      resizeObserver?.disconnect();
      window.removeEventListener("scroll", handleScroll, { capture: true });
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [open, mounted, step, isWideCard, directoryOpen]);

  // Keyboard navigation + Tab focus trap
  React.useEffect(() => {
    if (!open || !mounted) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
        return;
      }

      if (e.key === "ArrowRight") {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        if (!isLastStep) {
          e.preventDefault();
          onStepIndexChange(clampedIndex + 1);
        }
        return;
      }

      if (e.key === "ArrowLeft") {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        if (!isFirstStep) {
          e.preventDefault();
          onStepIndexChange(clampedIndex - 1);
        }
        return;
      }

      if (e.key === "Tab") {
        const focusables = getFocusableElements(cardRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          cardRef.current?.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (!cardRef.current?.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }
        if (e.shiftKey && (active === first || active === cardRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [
    open,
    mounted,
    clampedIndex,
    isFirstStep,
    isLastStep,
    onDismiss,
    onStepIndexChange,
  ]);

  if (!open || !mounted) return null;

  return createPortal(
    <div className="pointer-events-auto fixed inset-0 z-[60]" aria-hidden={false}>
      {/* Live region for screen readers */}
      <div className="sr-only" aria-live="polite">
        {`新手引导第 ${clampedIndex + 1} 步（共 ${ONBOARDING_TOUR_STEPS.length} 步）：${step.title}`}
      </div>

      {/* SVG Backdrop with rounded spotlight cutout */}
      <svg
        className="fixed inset-0 h-full w-full"
        aria-hidden="true"
        onClick={() => cardRef.current?.focus()}
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spotlight && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx={spotlight.radius}
                ry={spotlight.radius}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          mask={`url(#${maskId})`}
          className="fill-slate-950/55 transition-opacity duration-200 dark:fill-slate-950/75"
        />
      </svg>

      {/* Spotlight highlight ring */}
      {spotlight && (
        <div
          aria-hidden="true"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
            borderRadius: spotlight.radius,
          }}
          className="pointer-events-none fixed z-[60] border-2 border-primary shadow-[0_0_0_4px_rgba(37,99,235,0.22)] transition-all duration-200 dark:shadow-[0_0_0_4px_rgba(59,130,246,0.3)]"
        />
      )}

      {/* Floating Tour Card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        style={{
          top: popoverLayout.top,
          left: popoverLayout.left,
        }}
        className={cn(
          "fixed z-[61] flex max-h-[calc(100vh-32px)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl focus:outline-none",
          !layoutReady && "invisible",
          isWideCard
            ? "w-[min(540px,calc(100vw-32px))]"
            : "w-[min(420px,calc(100vw-32px))]",
        )}
      >
        {/* Fixed Header */}
        <div className="shrink-0 space-y-2.5 border-b border-border bg-card px-5 pt-4 pb-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Badge variant="info" className="shrink-0 gap-1">
                <Sparkles className="h-3 w-3" />
                {currentChapterLabel}
              </Badge>
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                第 {clampedIndex + 1} / {ONBOARDING_TOUR_STEPS.length} 步
              </span>
            </div>

            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDirectoryOpen((v) => !v)}
                aria-expanded={directoryOpen}
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <ListOrdered className="h-3.5 w-3.5" />
                <span>目录</span>
                {directoryOpen ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onDismiss}
                aria-label="关闭新手引导"
                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* 4-Chapter Clickable Progress Strip */}
          <div className="grid grid-cols-4 gap-1.5" aria-label="引导章节进度">
            {chapterProgress.map((chap) => {
              const fillPercent =
                chap.totalSteps > 0
                  ? Math.round((chap.completedSteps / chap.totalSteps) * 100)
                  : 0;
              return (
                <button
                  key={chap.id}
                  type="button"
                  onClick={() => {
                    onStepIndexChange(chap.firstStepIndex);
                    setDirectoryOpen(false);
                  }}
                  title={`跳到「${chap.label}」`}
                  className="group flex cursor-pointer flex-col gap-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                >
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-200",
                        chap.isDone || chap.isActive ? "bg-primary" : "bg-transparent",
                      )}
                      style={{ width: `${fillPercent}%` }}
                    />
                  </div>
                  <span
                    className={cn(
                      "truncate text-[10px] font-medium transition-colors",
                      chap.isActive
                        ? "text-primary"
                        : chap.isDone
                          ? "text-foreground/80 group-hover:text-primary"
                          : "text-muted-foreground group-hover:text-foreground",
                    )}
                  >
                    {chap.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Collapsible Directory Jump List */}
        {directoryOpen && (
          <div className="max-h-52 shrink-0 overflow-y-auto border-b border-border bg-muted/35 px-4 py-2.5">
            <div className="space-y-2">
              {TOUR_CHAPTERS.map((chap) => {
                const chapSteps = ONBOARDING_TOUR_STEPS.map((s, idx) => ({
                  step: s,
                  idx,
                })).filter((item) => item.step.chapter === chap.id);

                return (
                  <div key={chap.id} className="space-y-1">
                    <div className="px-1.5 text-[11px] font-semibold text-muted-foreground">
                      {chap.label}
                    </div>
                    <div className="space-y-0.5">
                      {chapSteps.map(({ step: item, idx }) => {
                        const active = idx === clampedIndex;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              onStepIndexChange(idx);
                              setDirectoryOpen(false);
                            }}
                            className={cn(
                              "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                              active
                                ? "bg-primary/10 font-semibold text-primary"
                                : "text-foreground/85 hover:bg-muted",
                            )}
                          >
                            <span className="truncate">
                              <span className="mr-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                                {idx + 1}.
                              </span>
                              {item.title}
                            </span>
                            {idx < clampedIndex && (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          <div className="space-y-1.5">
            <h2 id={titleId} className="text-base font-semibold leading-snug text-foreground">
              {step.title}
            </h2>
            <p id={descId} className="text-xs leading-relaxed text-muted-foreground">
              {step.summary}
            </p>
          </div>

          {/* Welcome visual 3-stage pipeline overview */}
          {step.id === "welcome" && (
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--stage1-border)] bg-[var(--stage1-soft)] p-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--stage1-fg)]">
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span>1. Stage 1 判场景</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                  读取车辆/环境快照，识别推荐场景与决策域
                </p>
              </div>
              <div className="rounded-xl border border-[var(--stage2-border)] bg-[var(--stage2-soft)] p-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--stage2-fg)]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>2. Stage 2 写话术</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                  自动匹配 Skill 手册，多模型生成车机推荐卡
                </p>
              </div>
              <div className="rounded-xl border border-border bg-muted/45 p-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Columns2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>3. 对比 & 协作</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                  表格/卡片横向评测，安全提交到团队分支
                </p>
              </div>
            </div>
          )}

          {/* Beginner highlights */}
          <ul className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
            {step.highlights.map((item, idx) => (
              <li
                key={idx}
                className="flex items-start gap-2 text-xs leading-relaxed text-foreground/90"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {/* Live contextual tip */}
          {contextualTip && (
            <div
              className={cn(
                "flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed",
                contextualTip.tone === "warning" &&
                  "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100",
                contextualTip.tone === "success" &&
                  "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-100",
                contextualTip.tone === "info" &&
                  "border-blue-200 bg-blue-50/70 text-blue-950 dark:border-blue-900 dark:bg-blue-950/45 dark:text-blue-100",
              )}
            >
              {contextualTip.tone === "warning" ? (
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : contextualTip.tone === "success" ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span>{contextualTip.text}</span>
            </div>
          )}

          {/* Final step live readiness checklist */}
          {step.id === "complete" && (
            <>
              <div className="space-y-2.5 rounded-xl border border-border bg-muted/25 p-3.5">
                <div className="text-xs font-semibold text-foreground">
                  上手前 3 步检查清单
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    {context.readyProviderCount > 0 ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <CircleAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    )}
                    <span>
                      ① 模型服务商：
                      {context.readyProviderCount > 0
                        ? `已就绪 ${context.readyProviderCount}/${context.totalProviderCount}`
                        : "尚未配置可用 Key"}
                    </span>
                  </div>
                  {context.readyProviderCount === 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onQuickOpenProviders}
                      className="h-7 gap-1 px-2 text-xs"
                    >
                      <KeyRound className="h-3 w-3" />
                      去配置模型与Key
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    {!context.isMainBranch ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <CircleAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    )}
                    <span>
                      ② 工作分支：
                      {!context.isMainBranch ? (
                        <>
                          当前位于{" "}
                          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                            {context.activeBranch}
                          </code>
                        </>
                      ) : (
                        "当前在只读 main 基线"
                      )}
                    </span>
                  </div>
                  {context.isMainBranch && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={onQuickCreateBranch}
                      className="h-7 gap-1 px-2 text-xs"
                    >
                      <GitBranch className="h-3 w-3" />
                      基于 main 新建开发分支
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>③ 推荐首测：运行默认样例 Stage 1 → 跑 Stage 2 → 保存到对比集</span>
                </div>
              </div>

              <div className="flex items-center justify-end">
                <a
                  href={getGuideHref()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>需要查字段或排障？打开完整使用手册 ↗</span>
                </a>
              </div>
            </>
          )}
        </div>

        {/* Fixed Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/25 px-5 py-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onDismiss}
              className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {isLastStep ? "关闭引导" : "跳过引导"}
            </Button>
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              ←/→ · Esc
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!isFirstStep && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onStepIndexChange(clampedIndex - 1)}
                className="h-8 gap-1 px-3 text-xs"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                上一步
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (isLastStep) {
                  onComplete();
                } else {
                  onStepIndexChange(clampedIndex + 1);
                }
              }}
              className="h-8 gap-1 px-3.5 text-xs"
            >
              <span>
                {isFirstStep
                  ? "开始引导"
                  : isLastStep
                    ? "完成并开始使用"
                    : "下一步"}
              </span>
              {!isLastStep && <ArrowRight className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
