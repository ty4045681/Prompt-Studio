import type { TourPlacement } from "@/lib/onboarding-tour";

export interface RectLike {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface SizeLike {
  width: number;
  height: number;
}

export interface ViewportLike {
  width: number;
  height: number;
}

export interface SpotlightFrame {
  top: number;
  left: number;
  width: number;
  height: number;
  radius: number;
}

export interface ComputedPopoverLayout {
  top: number;
  left: number;
  placement: TourPlacement;
  isDockedFallback: boolean;
}

export const DEFAULT_STICKY_HEADER_HEIGHT = 56;
const VIEWPORT_MARGIN = 16;
const POPOVER_GAP = 14;
const CLEARANCE_PADDING = 8;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function rectsOverlap(
  a: { top: number; left: number; width: number; height: number },
  b: { top: number; left: number; width: number; height: number },
  clearance = 0,
): boolean {
  return !(
    a.left + a.width <= b.left - clearance ||
    a.left >= b.left + b.width + clearance ||
    a.top + a.height <= b.top - clearance ||
    a.top >= b.top + b.height + clearance
  );
}

export function clampSpotlightRect(
  rawRect: RectLike,
  viewport: ViewportLike,
  options?: {
    padding?: number;
    stickyHeaderHeight?: number;
    isStickyHeaderTarget?: boolean;
    radius?: number;
  },
): SpotlightFrame | null {
  if (rawRect.width <= 0 || rawRect.height <= 0) {
    return null;
  }

  const padding = options?.padding ?? 6;
  const stickyHeaderHeight = options?.stickyHeaderHeight ?? DEFAULT_STICKY_HEADER_HEIGHT;
  const isStickyHeaderTarget = Boolean(options?.isStickyHeaderTarget);
  const radius = options?.radius ?? 12;

  const minTop = isStickyHeaderTarget ? 4 : stickyHeaderHeight + 4;
  const maxBottom = Math.max(minTop, viewport.height - 4);
  const minLeft = 4;
  const maxRight = Math.max(minLeft, viewport.width - 4);

  const paddedTop = rawRect.top - padding;
  const paddedLeft = rawRect.left - padding;
  const paddedRight = rawRect.left + rawRect.width + padding;
  const paddedBottom = rawRect.top + rawRect.height + padding;

  const top = clamp(paddedTop, minTop, maxBottom);
  const bottom = clamp(paddedBottom, minTop, maxBottom);
  const left = clamp(paddedLeft, minLeft, maxRight);
  const right = clamp(paddedRight, minLeft, maxRight);

  const width = right - left;
  const height = bottom - top;

  if (width <= 8 || height <= 8) {
    return null;
  }

  return {
    top: Math.round(top),
    left: Math.round(left),
    width: Math.round(width),
    height: Math.round(height),
    radius,
  };
}

export function computeScrollTopForTarget(
  rawRect: RectLike,
  currentScrollY: number,
  viewportHeight: number,
  stickyHeaderHeight = DEFAULT_STICKY_HEADER_HEIGHT,
): number | null {
  const safeTop = stickyHeaderHeight + 20;
  const effectiveBottom = rawRect.top + Math.min(rawRect.height, viewportHeight - safeTop - 40);

  if (rawRect.top >= safeTop && effectiveBottom <= viewportHeight - 24) {
    return null;
  }

  return Math.max(0, Math.round(currentScrollY + rawRect.top - stickyHeaderHeight - 24));
}

export function computeTourPopoverPosition(
  spotlight: SpotlightFrame | null,
  popoverSize: SizeLike,
  viewport: ViewportLike,
  preferredPlacement: TourPlacement,
): ComputedPopoverLayout {
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - popoverSize.width - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, viewport.height - popoverSize.height - VIEWPORT_MARGIN);

  if (!spotlight || preferredPlacement === "center") {
    return {
      top: clamp(Math.round((viewport.height - popoverSize.height) / 2), VIEWPORT_MARGIN, maxTop),
      left: clamp(Math.round((viewport.width - popoverSize.width) / 2), VIEWPORT_MARGIN, maxLeft),
      placement: "center",
      isDockedFallback: false,
    };
  }

  const order: Array<"bottom" | "top" | "right" | "left"> = [];
  const rawOrder: TourPlacement[] = [preferredPlacement, "bottom", "top", "right", "left"];
  for (const item of rawOrder) {
    if (item !== "center" && !order.includes(item)) {
      order.push(item);
    }
  }

  const spotlightCenterX = spotlight.left + spotlight.width / 2;
  const spotlightCenterY = spotlight.top + spotlight.height / 2;

  for (const side of order) {
    let candidateTop = VIEWPORT_MARGIN;
    let candidateLeft = VIEWPORT_MARGIN;

    if (side === "bottom") {
      candidateTop = spotlight.top + spotlight.height + POPOVER_GAP;
      candidateLeft = Math.round(spotlightCenterX - popoverSize.width / 2);
    } else if (side === "top") {
      candidateTop = spotlight.top - popoverSize.height - POPOVER_GAP;
      candidateLeft = Math.round(spotlightCenterX - popoverSize.width / 2);
    } else if (side === "right") {
      candidateLeft = spotlight.left + spotlight.width + POPOVER_GAP;
      candidateTop = Math.round(spotlightCenterY - popoverSize.height / 2);
    } else {
      candidateLeft = spotlight.left - popoverSize.width - POPOVER_GAP;
      candidateTop = Math.round(spotlightCenterY - popoverSize.height / 2);
    }

    const clampedTop = clamp(Math.round(candidateTop), VIEWPORT_MARGIN, maxTop);
    const clampedLeft = clamp(Math.round(candidateLeft), VIEWPORT_MARGIN, maxLeft);

    const candidateBox = {
      top: clampedTop,
      left: clampedLeft,
      width: popoverSize.width,
      height: popoverSize.height,
    };

    if (!rectsOverlap(candidateBox, spotlight, CLEARANCE_PADDING)) {
      return {
        top: clampedTop,
        left: clampedLeft,
        placement: side,
        isDockedFallback: false,
      };
    }
  }

  const dockedLeft =
    viewport.width < 640
      ? clamp(Math.round((viewport.width - popoverSize.width) / 2), VIEWPORT_MARGIN, maxLeft)
      : maxLeft;

  return {
    top: maxTop,
    left: dockedLeft,
    placement: "bottom",
    isDockedFallback: true,
  };
}
