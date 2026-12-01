"use client";

import * as React from "react";

export type FontSizeLevel = "sm" | "md" | "lg" | "xl";

export const FONT_SIZE_STORAGE_KEY = "car_rec_font_size_v1";

export interface FontSizePreset {
  level: FontSizeLevel;
  label: string;
  basePx: number;
  editorPx: number;
  gutterPx: number;
}

export const FONT_SIZE_ORDER: readonly FontSizeLevel[] = ["sm", "md", "lg", "xl"];

export const FONT_SIZE_PRESETS: Record<FontSizeLevel, FontSizePreset> = {
  sm: { level: "sm", label: "紧凑", basePx: 13, editorPx: 12, gutterPx: 11 },
  md: { level: "md", label: "标准", basePx: 14, editorPx: 13, gutterPx: 11 },
  lg: { level: "lg", label: "舒适", basePx: 16, editorPx: 15, gutterPx: 12 },
  xl: { level: "xl", label: "大号", basePx: 18, editorPx: 17, gutterPx: 13 },
};

function isFontSizeLevel(value: unknown): value is FontSizeLevel {
  return value === "sm" || value === "md" || value === "lg" || value === "xl";
}

interface FontSizeContextValue {
  fontSize: FontSizeLevel;
  preset: FontSizePreset;
  setFontSize: (level: FontSizeLevel) => void;
  increase: () => void;
  decrease: () => void;
  reset: () => void;
  canIncrease: boolean;
  canDecrease: boolean;
}

const DEFAULT_CONTEXT_VALUE: FontSizeContextValue = {
  fontSize: "md",
  preset: FONT_SIZE_PRESETS.md,
  setFontSize: () => {},
  increase: () => {},
  decrease: () => {},
  reset: () => {},
  canIncrease: true,
  canDecrease: true,
};

const FontSizeContext = React.createContext<FontSizeContextValue>(DEFAULT_CONTEXT_VALUE);

export function FontSizeProvider({ children }: { children: React.ReactNode }) {
  const [fontSize, setFontSizeState] = React.useState<FontSizeLevel>("md");

  React.useEffect(() => {
    try {
      const domVal = document.documentElement.dataset.fontSize;
      const stored = window.localStorage.getItem(FONT_SIZE_STORAGE_KEY);
      if (isFontSizeLevel(stored)) {
        setFontSizeState(stored);
        document.documentElement.dataset.fontSize = stored;
      } else if (isFontSizeLevel(domVal)) {
        setFontSizeState(domVal);
      } else {
        document.documentElement.dataset.fontSize = "md";
      }
    } catch {
      // ignore storage access issues
    }
  }, []);

  const setFontSize = React.useCallback((level: FontSizeLevel) => {
    setFontSizeState(level);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.fontSize = level;
    }
    try {
      window.localStorage.setItem(FONT_SIZE_STORAGE_KEY, level);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const index = FONT_SIZE_ORDER.indexOf(fontSize);
  const canDecrease = index > 0;
  const canIncrease = index < FONT_SIZE_ORDER.length - 1;

  const decrease = React.useCallback(() => {
    const idx = FONT_SIZE_ORDER.indexOf(fontSize);
    if (idx > 0) {
      setFontSize(FONT_SIZE_ORDER[idx - 1]);
    }
  }, [fontSize, setFontSize]);

  const increase = React.useCallback(() => {
    const idx = FONT_SIZE_ORDER.indexOf(fontSize);
    if (idx < FONT_SIZE_ORDER.length - 1) {
      setFontSize(FONT_SIZE_ORDER[idx + 1]);
    }
  }, [fontSize, setFontSize]);

  const reset = React.useCallback(() => {
    setFontSize("md");
  }, [setFontSize]);

  const value = React.useMemo<FontSizeContextValue>(
    () => ({
      fontSize,
      preset: FONT_SIZE_PRESETS[fontSize],
      setFontSize,
      increase,
      decrease,
      reset,
      canIncrease,
      canDecrease,
    }),
    [fontSize, setFontSize, increase, decrease, reset, canIncrease, canDecrease],
  );

  return (
    <FontSizeContext.Provider value={value}>{children}</FontSizeContext.Provider>
  );
}

export function useFontSize(): FontSizeContextValue {
  return React.useContext(FontSizeContext);
}
