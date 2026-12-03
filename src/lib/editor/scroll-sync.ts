export interface ScrollAnchor {
  sourceLine: number;
  previewTop: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function interpolateSegment(
  x: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const span = x1 - x0;
  if (span <= 0) {
    return y0;
  }
  const ratio = clamp((x - x0) / span, 0, 1);
  return y0 + ratio * (y1 - y0);
}

/**
 * Sort raw source-line/preview-offset pairs and keep a strictly monotonic sequence
 * in both `sourceLine` and `previewTop`.
 */
export function normalizeScrollAnchors(raw: ScrollAnchor[]): ScrollAnchor[] {
  const valid = raw
    .filter(
      (anchor) =>
        Number.isFinite(anchor.sourceLine) &&
        Number.isFinite(anchor.previewTop) &&
        anchor.sourceLine >= 1 &&
        anchor.previewTop >= 0,
    )
    .sort((a, b) => a.sourceLine - b.sourceLine || a.previewTop - b.previewTop);

  const normalized: ScrollAnchor[] = [];
  for (const anchor of valid) {
    const prev = normalized[normalized.length - 1];
    if (!prev || (anchor.sourceLine > prev.sourceLine && anchor.previewTop > prev.previewTop)) {
      normalized.push({ sourceLine: anchor.sourceLine, previewTop: anchor.previewTop });
    }
  }
  return normalized;
}

/**
 * Proportional scroll-top fallback used when a document has at most 1 logical line
 * (e.g. a very long wrapped single paragraph).
 */
export function mapProportionalScrollTop(
  sourceScrollTop: number,
  sourceMaxScroll: number,
  targetMaxScroll: number,
): number {
  const safeTargetMax = Number.isFinite(targetMaxScroll)
    ? Math.max(0, targetMaxScroll)
    : 0;
  const safeSourceMax = Number.isFinite(sourceMaxScroll)
    ? Math.max(0, sourceMaxScroll)
    : 0;
  if (
    safeTargetMax <= 0 ||
    safeSourceMax <= 0 ||
    !Number.isFinite(sourceScrollTop) ||
    sourceScrollTop <= 0
  ) {
    return 0;
  }
  const ratio = clamp(sourceScrollTop / safeSourceMax, 0, 1);
  return clamp(ratio * safeTargetMax, 0, safeTargetMax);
}

/**
 * Map a 1-based (possibly fractional) source line number to a preview `scrollTop` offset.
 */
export function mapSourceLineToPreviewScrollTop(
  sourceLine: number,
  totalLines: number,
  anchors: ScrollAnchor[],
  previewMaxScroll: number,
): number {
  const safeTotalLines = Number.isFinite(totalLines) ? Math.max(1, totalLines) : 1;
  const safeMaxScroll = Number.isFinite(previewMaxScroll) ? Math.max(0, previewMaxScroll) : 0;

  if (
    safeMaxScroll <= 0 ||
    safeTotalLines <= 1 ||
    !Number.isFinite(sourceLine) ||
    sourceLine <= 1
  ) {
    return 0;
  }
  if (sourceLine >= safeTotalLines) {
    return safeMaxScroll;
  }

  const normalized = normalizeScrollAnchors(anchors).filter(
    (anchor) => anchor.sourceLine <= safeTotalLines,
  );
  if (normalized.length === 0) {
    return clamp(
      interpolateSegment(sourceLine, 1, 0, safeTotalLines, safeMaxScroll),
      0,
      safeMaxScroll,
    );
  }

  const first = normalized[0];
  if (sourceLine <= first.sourceLine) {
    return clamp(
      interpolateSegment(sourceLine, 1, 0, first.sourceLine, first.previewTop),
      0,
      safeMaxScroll,
    );
  }

  const last = normalized[normalized.length - 1];
  if (sourceLine >= last.sourceLine) {
    if (last.previewTop >= safeMaxScroll || last.sourceLine >= safeTotalLines) {
      return safeMaxScroll;
    }
    return clamp(
      interpolateSegment(
        sourceLine,
        last.sourceLine,
        last.previewTop,
        safeTotalLines,
        safeMaxScroll,
      ),
      0,
      safeMaxScroll,
    );
  }

  for (let i = 1; i < normalized.length; i += 1) {
    const prev = normalized[i - 1];
    const next = normalized[i];
    if (sourceLine <= next.sourceLine) {
      return clamp(
        interpolateSegment(
          sourceLine,
          prev.sourceLine,
          prev.previewTop,
          next.sourceLine,
          next.previewTop,
        ),
        0,
        safeMaxScroll,
      );
    }
  }

  return safeMaxScroll;
}

/**
 * Map a preview `scrollTop` offset back to a 1-based (possibly fractional) source line number.
 */
export function mapPreviewScrollTopToSourceLine(
  previewScrollTop: number,
  previewMaxScroll: number,
  totalLines: number,
  anchors: ScrollAnchor[],
): number {
  const safeTotalLines = Number.isFinite(totalLines) ? Math.max(1, totalLines) : 1;
  const safeMaxScroll = Number.isFinite(previewMaxScroll) ? Math.max(0, previewMaxScroll) : 0;

  if (
    safeTotalLines <= 1 ||
    safeMaxScroll <= 0 ||
    !Number.isFinite(previewScrollTop) ||
    previewScrollTop <= 0
  ) {
    return 1;
  }
  if (previewScrollTop >= safeMaxScroll) {
    return safeTotalLines;
  }

  const normalized = normalizeScrollAnchors(anchors).filter(
    (anchor) => anchor.sourceLine <= safeTotalLines,
  );
  if (normalized.length === 0) {
    return clamp(
      interpolateSegment(previewScrollTop, 0, 1, safeMaxScroll, safeTotalLines),
      1,
      safeTotalLines,
    );
  }

  const first = normalized[0];
  if (previewScrollTop <= first.previewTop) {
    return clamp(
      interpolateSegment(previewScrollTop, 0, 1, first.previewTop, first.sourceLine),
      1,
      safeTotalLines,
    );
  }

  const last = normalized[normalized.length - 1];
  if (previewScrollTop >= last.previewTop) {
    return clamp(
      interpolateSegment(
        previewScrollTop,
        last.previewTop,
        last.sourceLine,
        safeMaxScroll,
        safeTotalLines,
      ),
      1,
      safeTotalLines,
    );
  }

  for (let i = 1; i < normalized.length; i += 1) {
    const prev = normalized[i - 1];
    const next = normalized[i];
    if (previewScrollTop <= next.previewTop) {
      return clamp(
        interpolateSegment(
          previewScrollTop,
          prev.previewTop,
          prev.sourceLine,
          next.previewTop,
          next.sourceLine,
        ),
        1,
        safeTotalLines,
      );
    }
  }

  return safeTotalLines;
}
