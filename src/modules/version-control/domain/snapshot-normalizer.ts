import { formatJsonText } from "@/lib/editor/json-diagnostics";
import { formatMarkdownWithPrettier } from "@/lib/editor/markdown-formatter";
import { sha256Hex } from "@/lib/prompt-engine";
import { canonicalizeAssetSnapshot } from "@/modules/version-control/domain/diff-merge";
import {
  SNAPSHOT_FIELD_DEFS,
  type ConflictResolutionChoice,
  type SnapshotFieldKey,
  type WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";

const MAX_NORMALIZE_CACHE_ENTRIES = 1000;
const normalizationCache = new Map<string, string>();

const FIELD_LANGUAGE_MAP = new Map<SnapshotFieldKey, "markdown" | "json">(
  SNAPSHOT_FIELD_DEFS.map((def) => [def.key, def.language]),
);

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

function getCachedValue(cacheKey: string): string | undefined {
  const hit = normalizationCache.get(cacheKey);
  if (hit === undefined) {
    return undefined;
  }
  // Refresh insertion order for LRU eviction
  normalizationCache.delete(cacheKey);
  normalizationCache.set(cacheKey, hit);
  return hit;
}

function setCachedValue(cacheKey: string, value: string): void {
  if (normalizationCache.has(cacheKey)) {
    normalizationCache.delete(cacheKey);
  } else if (normalizationCache.size >= MAX_NORMALIZE_CACHE_ENTRIES) {
    const oldestKey = normalizationCache.keys().next().value;
    if (oldestKey !== undefined) {
      normalizationCache.delete(oldestKey);
    }
  }
  normalizationCache.set(cacheKey, value);
}

/**
 * Clear the in-memory snapshot value normalization cache (mainly for isolated tests).
 */
export function clearSnapshotNormalizationCache(): void {
  normalizationCache.clear();
}

/**
 * Normalize a single prompt/skill/JSON field using the exact editor formatting rules,
 * falling back safely to newline-normalized original text if formatting fails.
 */
export async function normalizeSnapshotValue(
  value: string,
  language: "markdown" | "json",
): Promise<string> {
  const newlineNormalized = normalizeNewlines(value);
  const cacheKey = `${language}:${sha256Hex(newlineNormalized)}`;
  const cached = getCachedValue(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  let formatted = newlineNormalized;
  if (language === "json") {
    const res = formatJsonText(newlineNormalized);
    formatted = res.ok ? res.text : newlineNormalized;
  } else {
    const res = await formatMarkdownWithPrettier(newlineNormalized);
    formatted = res.ok ? res.text : newlineNormalized;
  }

  setCachedValue(cacheKey, formatted);
  return formatted;
}

/**
 * Normalize all fields and skill documents in a `WorkspaceAssetSnapshot` in parallel.
 */
export async function normalizeAssetSnapshot(
  snapshot: WorkspaceAssetSnapshot,
): Promise<WorkspaceAssetSnapshot> {
  const canonical = canonicalizeAssetSnapshot(snapshot);

  const [normalizedFields, normalizedSkillEntries] = await Promise.all([
    Promise.all(
      SNAPSHOT_FIELD_DEFS.map(async (def) => [
        def.key,
        await normalizeSnapshotValue(canonical[def.key], def.language),
      ] as const),
    ),
    Promise.all(
      Object.entries(canonical.skills).map(async ([fileName, content]) => [
        fileName,
        await normalizeSnapshotValue(content, "markdown"),
      ] as const),
    ),
  ]);

  const nextSnapshot: WorkspaceAssetSnapshot = {
    ...canonical,
    skills: Object.fromEntries(normalizedSkillEntries),
  };
  for (const [key, normalizedText] of normalizedFields) {
    nextSnapshot[key] = normalizedText;
  }

  return canonicalizeAssetSnapshot(nextSnapshot);
}

/**
 * Normalize `"custom"` string values in conflict resolutions according to target field/skill language.
 */
export async function normalizeConflictResolutions(
  resolutions?: Record<string, ConflictResolutionChoice>,
): Promise<Record<string, ConflictResolutionChoice> | undefined> {
  if (!resolutions) {
    return undefined;
  }

  const normalizedEntries = await Promise.all(
    Object.entries(resolutions).map(async ([conflictId, choice]) => {
      if (choice.choice !== "custom" || typeof choice.customValue !== "string") {
        return [conflictId, choice] as const;
      }

      let language: "markdown" | "json" = "markdown";
      if (conflictId.startsWith("field:")) {
        const fieldKey = conflictId.slice("field:".length) as SnapshotFieldKey;
        language = FIELD_LANGUAGE_MAP.get(fieldKey) ?? "markdown";
      }

      const normalizedCustomValue = await normalizeSnapshotValue(choice.customValue, language);
      return [
        conflictId,
        {
          ...choice,
          customValue: normalizedCustomValue,
        },
      ] as const;
    }),
  );

  return Object.fromEntries(normalizedEntries);
}
