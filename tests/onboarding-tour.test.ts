import { describe, expect, it } from "vitest";
import {
  ONBOARDING_TOUR_STEPS,
  ONBOARDING_TOUR_VERSION,
  TOUR_CHAPTERS,
  createDefaultOnboardingTourState,
  getTourChapterProgress,
  isTourStateAhead,
  mergeTourStates,
  normalizeOnboardingTourState,
  readLocalTourState,
  resolveNextTourStatus,
  resolveTourReturnFocusTarget,
  shouldAutoStartOnboardingTour,
  writeLocalTourState,
} from "@/lib/onboarding-tour";
import {
  clampSpotlightRect,
  computeScrollTopForTarget,
  computeTourPopoverPosition,
} from "@/lib/tour-positioning";

describe("onboarding-tour catalog & state machine", () => {
  it("defines 4 chapters and 13 unique beginner-friendly steps covering all anchors", () => {
    expect(TOUR_CHAPTERS.map((c) => c.id)).toEqual([
      "welcome",
      "setup",
      "pipeline",
      "collab",
    ]);
    expect(ONBOARDING_TOUR_STEPS).toHaveLength(13);

    const ids = new Set(ONBOARDING_TOUR_STEPS.map((s) => s.id));
    expect(ids.size).toBe(13);

    const expectedTargetIds = [
      "topbar-providers",
      "topbar-skills",
      "topbar-reset",
      "stage1-inputs",
      "stage1-actions",
      "stage2-bridge",
      "stage2-header",
      "comparison-panel",
      "topbar-branch",
      "topbar-notifications",
      "topbar-prefs-governance",
      "topbar-tour",
    ];
    const actualTargetIds = ONBOARDING_TOUR_STEPS.map((s) => s.targetTourId).filter(
      (id): id is string => Boolean(id),
    );
    expect(actualTargetIds).toEqual(expectedTargetIds);
    expect(new Set(actualTargetIds).size).toBe(12);

    const chapterIds = new Set(TOUR_CHAPTERS.map((c) => c.id));
    for (const step of ONBOARDING_TOUR_STEPS) {
      expect(chapterIds.has(step.chapter)).toBe(true);
      expect(step.title.trim().length).toBeGreaterThan(0);
      expect(step.summary.trim().length).toBeGreaterThan(0);
      expect(step.highlights.length).toBeGreaterThanOrEqual(2);
      if (step.id !== "welcome") {
        expect(step.targetTourId).toBeTruthy();
      } else {
        expect(step.targetTourId).toBeNull();
      }
    }
  });

  it("auto-starts only when pending or outdated and not blocked by active modal or prior trigger", () => {
    const pending = createDefaultOnboardingTourState();
    expect(
      shouldAutoStartOnboardingTour({
        tourState: pending,
        hasBlockingModal: false,
        alreadyAutoTriggered: false,
      }),
    ).toBe(true);

    expect(
      shouldAutoStartOnboardingTour({
        tourState: pending,
        hasBlockingModal: true,
        alreadyAutoTriggered: false,
      }),
    ).toBe(false);

    expect(
      shouldAutoStartOnboardingTour({
        tourState: pending,
        hasBlockingModal: false,
        alreadyAutoTriggered: true,
      }),
    ).toBe(false);

    expect(
      shouldAutoStartOnboardingTour({
        tourState: {
          version: ONBOARDING_TOUR_VERSION,
          status: "completed",
          updatedAt: "2026-12-02T00:00:00.000Z",
        },
        hasBlockingModal: false,
        alreadyAutoTriggered: false,
      }),
    ).toBe(false);

    expect(
      shouldAutoStartOnboardingTour({
        tourState: {
          version: ONBOARDING_TOUR_VERSION,
          status: "dismissed",
          updatedAt: "2026-12-02T00:00:00.000Z",
        },
        hasBlockingModal: false,
        alreadyAutoTriggered: false,
      }),
    ).toBe(false);

    expect(
      shouldAutoStartOnboardingTour({
        tourState: {
          version: 1,
          status: "completed",
          updatedAt: "2026-12-02T00:00:00.000Z",
        },
        currentVersion: 2,
        hasBlockingModal: false,
        alreadyAutoTriggered: false,
      }),
    ).toBe(true);
  });

  it("transitions status cleanly and never downgrades completed tour when dismissing replay", () => {
    const now = "2026-12-02T04:00:00.000Z";
    const pending = createDefaultOnboardingTourState();

    const dismissed = resolveNextTourStatus(pending, "dismiss", now);
    expect(dismissed).toEqual({
      version: ONBOARDING_TOUR_VERSION,
      status: "dismissed",
      updatedAt: now,
    });

    const completed = resolveNextTourStatus(dismissed, "complete", "2026-12-02T04:05:00.000Z");
    expect(completed).toEqual({
      version: ONBOARDING_TOUR_VERSION,
      status: "completed",
      updatedAt: "2026-12-02T04:05:00.000Z",
    });

    const afterReplayEsc = resolveNextTourStatus(
      completed,
      "dismiss",
      "2026-12-02T04:10:00.000Z",
    );
    expect(afterReplayEsc).toEqual(completed);
  });

  it("merges server and local tour states preferring higher version and completion", () => {
    const serverPending = createDefaultOnboardingTourState();
    const localCompleted = {
      version: ONBOARDING_TOUR_VERSION,
      status: "completed" as const,
      updatedAt: "2026-12-02T04:00:00.000Z",
    };

    expect(mergeTourStates(serverPending, localCompleted)).toEqual(localCompleted);
    expect(mergeTourStates(localCompleted, serverPending)).toEqual(localCompleted);

    const higherLocal = {
      version: ONBOARDING_TOUR_VERSION + 1,
      status: "dismissed" as const,
      updatedAt: "2026-12-02T04:02:00.000Z",
    };
    expect(mergeTourStates(localCompleted, higherLocal)).toEqual(higherLocal);
    expect(normalizeOnboardingTourState(null)).toEqual(serverPending);

    // Malformed fields normalize cleanly
    expect(
      normalizeOnboardingTourState({
        version: 0,
        status: "bogus" as never,
        updatedAt: 999 as never,
      }),
    ).toEqual(serverPending);
    expect(
      normalizeOnboardingTourState({
        version: -2,
        status: "completed",
        updatedAt: "2026-12-02T04:00:00.000Z",
      }),
    ).toEqual({
      version: ONBOARDING_TOUR_VERSION,
      status: "completed",
      updatedAt: "2026-12-02T04:00:00.000Z",
    });
    expect(
      normalizeOnboardingTourState({
        version: 1.5,
        status: "dismissed",
        updatedAt: null,
      }),
    ).toEqual({
      version: ONBOARDING_TOUR_VERSION,
      status: "dismissed",
      updatedAt: null,
    });

    // Same status prefers newer timestamp & isTourStateAhead detects strict advance
    const earlierDismissed = {
      version: ONBOARDING_TOUR_VERSION,
      status: "dismissed" as const,
      updatedAt: "2026-12-02T04:00:00.000Z",
    };
    const laterDismissed = {
      version: ONBOARDING_TOUR_VERSION,
      status: "dismissed" as const,
      updatedAt: "2026-12-02T05:00:00.000Z",
    };
    expect(mergeTourStates(earlierDismissed, laterDismissed)).toEqual(laterDismissed);
    expect(isTourStateAhead(laterDismissed, earlierDismissed)).toBe(true);
    expect(isTourStateAhead(earlierDismissed, laterDismissed)).toBe(false);
    expect(isTourStateAhead(localCompleted, laterDismissed)).toBe(true);
    expect(isTourStateAhead(higherLocal, localCompleted)).toBe(true);
    expect(isTourStateAhead(serverPending, serverPending)).toBe(false);
  });

  it("handles SSR localStorage absence safely and computes contextual tips accurately", () => {
    expect(readLocalTourState("user-1")).toBeNull();
    expect(() =>
      writeLocalTourState("user-1", createDefaultOnboardingTourState()),
    ).not.toThrow();

    const byId = new Map(ONBOARDING_TOUR_STEPS.map((s) => [s.id, s]));
    const readyCtx = {
      readyProviderCount: 2,
      totalProviderCount: 6,
      isMainBranch: false,
      activeBranch: "work/alice",
      skillCount: 4,
      hasStage1Result: true,
    };
    const mainEmptyCtx = {
      readyProviderCount: 0,
      totalProviderCount: 6,
      isMainBranch: true,
      activeBranch: "main",
      skillCount: 4,
      hasStage1Result: false,
    };

    expect(byId.get("welcome")?.getContextualTip?.(readyCtx)?.tone).toBe("info");
    expect(byId.get("welcome")?.getContextualTip?.(mainEmptyCtx)?.tone).toBe("warning");
    expect(byId.get("providers")?.getContextualTip?.(readyCtx)?.tone).toBe("success");
    expect(byId.get("providers")?.getContextualTip?.(mainEmptyCtx)?.tone).toBe("warning");
    expect(byId.get("skills")?.getContextualTip?.(readyCtx)?.text).toContain("4");
    expect(byId.get("reset-default")?.getContextualTip?.(readyCtx)).toBeNull();
    expect(byId.get("reset-default")?.getContextualTip?.(mainEmptyCtx)?.tone).toBe("info");
    expect(byId.get("stage2-bridge")?.getContextualTip?.(readyCtx)?.tone).toBe("success");
    expect(byId.get("stage2-bridge")?.getContextualTip?.(mainEmptyCtx)?.tone).toBe("info");
    expect(byId.get("git-branch")?.getContextualTip?.(readyCtx)).toBeNull();
    expect(byId.get("git-branch")?.getContextualTip?.(mainEmptyCtx)?.tone).toBe("warning");
  });

  it("computes accurate chapter progress across steps", () => {
    const startProgress = getTourChapterProgress(0);
    expect(startProgress.reduce((sum, c) => sum + c.totalSteps, 0)).toBe(13);
    expect(startProgress[0]).toMatchObject({
      id: "welcome",
      isActive: true,
      isDone: false,
      firstStepIndex: 0,
    });

    const midProgress = getTourChapterProgress(6); // pipeline step
    expect(midProgress[0].isDone).toBe(true);
    expect(midProgress[1].isDone).toBe(true);
    expect(midProgress[2].isActive).toBe(true);
    expect(midProgress[2].completedSteps).toBeGreaterThan(0);

    const endProgress = getTourChapterProgress(12);
    expect(endProgress[3].isActive).toBe(true);
    expect(endProgress[3].completedSteps).toBe(endProgress[3].totalSteps);
  });
});

describe("tour-positioning engine", () => {
  it("clips non-header spotlights below sticky header while preserving sticky header buttons", () => {
    const viewport = { width: 1280, height: 800 };

    const behindHeader = clampSpotlightRect(
      { top: 20, left: 100, width: 500, height: 200 },
      viewport,
      { isStickyHeaderTarget: false, stickyHeaderHeight: 56 },
    );
    expect(behindHeader).not.toBeNull();
    expect(behindHeader!.top).toBeGreaterThanOrEqual(60);

    const headerButton = clampSpotlightRect(
      { top: 8, left: 980, width: 110, height: 36 },
      viewport,
      { isStickyHeaderTarget: true, stickyHeaderHeight: 56 },
    );
    expect(headerButton).not.toBeNull();
    expect(headerButton!.top).toBeLessThanOrEqual(8);

    const offscreen = clampSpotlightRect(
      { top: -400, left: 0, width: 300, height: 100 },
      viewport,
    );
    expect(offscreen).toBeNull();

    const zeroWidth = clampSpotlightRect(
      { top: 120, left: 120, width: 0, height: 40 },
      viewport,
    );
    expect(zeroWidth).toBeNull();

    const zeroHeight = clampSpotlightRect(
      { top: 120, left: 120, width: 100, height: 0 },
      viewport,
    );
    expect(zeroHeight).toBeNull();
  });

  it("places popover without overlapping spotlight and clamps inside viewport margins", () => {
    const viewport = { width: 1280, height: 800 };
    const popoverSize = { width: 400, height: 280 };

    // Centered when spotlight is null
    const centered = computeTourPopoverPosition(null, popoverSize, viewport, "center");
    expect(centered.placement).toBe("center");
    expect(centered.isDockedFallback).toBe(false);
    expect(centered.left).toBe(Math.round((1280 - 400) / 2));

    // TopBar right-edge button: places below & clamps left within right margin
    const topRightButton = { top: 6, left: 1120, width: 120, height: 40, radius: 10 };
    const belowRight = computeTourPopoverPosition(
      topRightButton,
      popoverSize,
      viewport,
      "bottom",
    );
    expect(belowRight.isDockedFallback).toBe(false);
    expect(belowRight.placement).toBe("bottom");
    expect(belowRight.top).toBeGreaterThanOrEqual(topRightButton.top + topRightButton.height);
    expect(belowRight.left + popoverSize.width).toBeLessThanOrEqual(viewport.width - 16);

    // Bottom panel: flips to top when bottom has no space
    const bottomPanel = { top: 520, left: 100, width: 1000, height: 260, radius: 12 };
    const abovePanel = computeTourPopoverPosition(
      bottomPanel,
      popoverSize,
      viewport,
      "bottom",
    );
    expect(abovePanel.isDockedFallback).toBe(false);
    expect(abovePanel.placement).toBe("top");
    expect(abovePanel.top + popoverSize.height).toBeLessThanOrEqual(bottomPanel.top);
  });

  it("uses docked fallback cleanly for huge targets on desktop and mobile", () => {
    const hugeTarget = { top: 64, left: 20, width: 1200, height: 700, radius: 12 };

    const desktopDocked = computeTourPopoverPosition(
      hugeTarget,
      { width: 400, height: 280 },
      { width: 1280, height: 800 },
      "bottom",
    );
    expect(desktopDocked.isDockedFallback).toBe(true);
    expect(desktopDocked.left).toBe(1280 - 400 - 16);
    expect(desktopDocked.top).toBe(800 - 280 - 16);

    const mobileDocked = computeTourPopoverPosition(
      { top: 64, left: 8, width: 359, height: 580, radius: 12 },
      { width: 343, height: 280 },
      { width: 375, height: 667 },
      "bottom",
    );
    expect(mobileDocked.isDockedFallback).toBe(true);
    expect(mobileDocked.left).toBe(16);
    expect(mobileDocked.top).toBe(667 - 280 - 16);
  });

  it("computes scroll top only when target is obscured or offscreen", () => {
    expect(computeScrollTopForTarget({ top: 120, left: 0, width: 400, height: 240 }, 0, 800)).toBeNull();
    expect(computeScrollTopForTarget({ top: 20, left: 0, width: 400, height: 240 }, 300, 800)).toBe(240);
    expect(computeScrollTopForTarget({ top: 900, left: 0, width: 400, height: 240 }, 0, 800)).toBe(820);
  });
});

describe("resolveTourReturnFocusTarget", () => {
  it("returns the topbar help trigger when activeElement is inside [role='menu']", () => {
    const topbarTrigger = { focus: () => {} } as unknown as HTMLElement;
    const menuNode = {} as Element;
    const menuItem = {
      focus: () => {},
      closest: (selector: string) => (selector === '[role="menu"]' ? menuNode : null),
    } as unknown as Element;
    const doc = {
      querySelector: (selector: string) =>
        selector === '[data-tour="topbar-tour"]' ? topbarTrigger : null,
    };

    expect(resolveTourReturnFocusTarget(menuItem, doc)).toBe(topbarTrigger);
  });

  it("returns activeElement directly when it is focusable and not inside [role='menu']", () => {
    const standaloneButton = {
      focus: () => {},
      closest: () => null,
    } as unknown as Element;
    const doc = {
      querySelector: () => null,
    };

    expect(resolveTourReturnFocusTarget(standaloneButton, doc)).toBe(standaloneButton);
    expect(resolveTourReturnFocusTarget(null, doc)).toBeNull();
    expect(
      resolveTourReturnFocusTarget({ closest: () => null } as unknown as Element, doc),
    ).toBeNull();
  });
});
