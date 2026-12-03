# VCS Baseline & Auto-Normalization Design

**Date**: 2026-12-03
**Branch**: `feat/editor-upgrade`
**Status**: Approved

## 1. Problem & Goal

The studio editor upgrade introduced Prettier Markdown formatting (with `{{variable}}` sentinel protection) and 2-space JSON formatting. However:
1. The initial baseline assets in `src/lib/presets.ts`, `data/skills/*.md`, and existing `data/studio.db` (`main`) were stored before formatting rules existed (missing blank lines after headings, unpadded GFM tables, missing trailing newlines, bare un-fenced JSON examples in `outputSchema`).
2. Clicking 「规范化」 in the upgraded editor or merging pre-upgrade branches (e.g., `work/徐敏`) into a normalized `main` introduces noisy formatting-only diffs and false three-way merge conflicts.

Goal: Make the VCS baseline and subsequent commits/diffs/merges share the exact canonical formatting rules as the editor, while preserving safe fallbacks and keeping working-tree draft edits literal until committed.

## 2. Approved Decisions

1. **Strategy (Approach 1)**:
   - Normalize baseline assets (`presets.ts`, `data/skills/*.md`, and existing `data/studio.db` `main` via an idempotent System commit).
   - Auto-normalize snapshots on commit/sync/merge writes (`commitBranchDraft`, `syncBranchHead`, `syncMainIntoBranch`, `createMergeRequest`, `mergeIntoMain`, `revertCommitOnBranch`).
   - Auto-normalize snapshots before `commits` / `branch-vs-main` diffs and before three-way merges (`diffCommitsOrWorking`, `syncBranchHead`, `syncMainIntoBranch`, `createMergeRequest`, `mergeIntoMain`, `revertCommitOnBranch`).
2. **Working Draft Semantics**:
   - `getEffectiveBranchView` (`isDirty`, `diffFromHead` for `mode === "working"`) stays strictly literal so formatting or whitespace edits show up immediately in the UI.
   - Committing (`commitBranchDraft`) auto-normalizes before persisting, and the UI refreshes from server bootstrap (`loadBootstrap()`), syncing the canonicalized text back into the editors.
   - Pure formatting edits against an already-normalized branch head throw `NOTHING_TO_COMMIT` on direct commit, or clear the formatting-only draft cleanly during `syncMainIntoBranch` / `mergeIntoMain` with `autoCommitMessage`.
3. **`outputSchema` & Legacy `main` Migration**:
   - Wrap the JSON example objects inside `DEFAULT_STAGE1_INPUTS.outputSchema` and `DEFAULT_STAGE2_PROMPT.outputSchema` in ```` ```json ... ``` ```` code fences so Prettier preserves 2-space JSON indentation and Markdown preview renders syntax-highlighted code blocks.
   - Store the exact pre-upgrade strings as `LEGACY_STAGE1_OUTPUT_SCHEMA` and `LEGACY_STAGE2_OUTPUT_SCHEMA` so `ensureMainNormalized()` upgrades unmodified legacy preset schemas on existing databases without overwriting user customizations.

## 3. Shared Formatting Contract & Cache

Module: `src/modules/version-control/domain/snapshot-normalizer.ts`

- **Markdown fields & Skill documents** (`SNAPSHOT_FIELD_DEFS` with `language: "markdown"`, and all `skills/*.md`):
  - Normalize `\r\n` -> `\n`.
  - Format with `formatMarkdownWithPrettier` (`src/lib/editor/markdown-formatter.ts`): `proseWrap: "preserve"`, `tabWidth: 2`, `{{var}}` sentinel protection.
  - On `FORMAT_ERROR` or `SENTINEL_MISMATCH`, fall back safely to newline-normalized original text.
- **JSON fields** (`stage1FenceData`, `stage1DataSnapshot`, `language: "json"`):
  - Normalize `\r\n` -> `\n`.
  - Format with `formatJsonText` (`src/lib/editor/json-diagnostics.ts`, 2-space indent).
  - On invalid JSON (`!res.ok`), fall back safely to newline-normalized original text without blocking commits/merges.
- **Bounded LRU Cache**:
  - In-memory `Map<string, string>` capped at `MAX_NORMALIZE_CACHE_ENTRIES = 1000`, keyed by `${language}:${sha256Hex(newlineNormalizedText)}`.
- **Conflict Resolution Custom Values**:
  - `normalizeConflictResolutions` normalizes `"custom"` string values according to `field:<key>` language (`SNAPSHOT_FIELD_DEFS`) or `"markdown"` for `skill:<name>`; `"ours"`, `"theirs"`, and `null` remain untouched.

## 4. Architecture: Async Pre-Normalization + Sync SQLite Transactions

`node:sqlite` transactions via `UnitOfWork.runInWriteTransaction()` are strictly synchronous, whereas `formatMarkdownWithPrettier` dynamically imports `prettier/standalone` and `prettier/plugins/markdown` (`async`).

All async VCS mutations follow a deterministic **pre-normalize + TOCTOU verify** pattern (bounded retry loop, max 2 attempts):
1. Read target branches, commits, LCA, and user draft **outside** the write transaction and `await` `normalizeAssetSnapshot(...)` / `normalizeConflictResolutions(...)`, capturing `observedHeadCommitId`, `observedMainHeadId`, `observedLcaId`, and `rawDraftHash`.
2. Enter `this.uow.runInWriteTransaction(...)` and execute synchronous validation (session check, branch protection, role check, conflict guards).
3. Verify the observed branch head commit IDs and draft snapshot hash have not changed concurrently; if they changed, return a retry signal (max 2 attempts, then throw `AppError("BRANCH_HEAD_CONFLICT", ..., 409)`).
4. Execute three-way merge / diff / persistence using canonical normalized snapshots (`commitSnapshotInTx` accepts optional `normalizedParentBaseSnap` so `changeSummary` compares normalized base vs canonical target and avoids listing untouched formatted fields; pure formatting upgrade commits use `"规范化文档格式"`).

## 5. AppContainer Readiness & Route Integration

- `next.config.ts` marks `"prettier"` alongside `"node:sqlite"` in `serverExternalPackages` so Turbopack/Next.js server runtime resolves Prettier dynamically without bundler issues.
- `AppContainer` (`src/shared/app-container.ts`) adds `autoNormalizeMain?: boolean` (default `false` in `createAppContainer` for isolated sync unit tests; `true` in `getAppContainer()` singleton) and `ensureReady(): Promise<void>`.
- `ensureReady()` memoizes a single flight promise invoking `vcs.ensureMainNormalized()`, resetting on failure, and `getAppContainer()` eagerly kicks off `void container.ensureReady()`.
- Route handlers (`src/lib/server/vcs-route-handlers.ts`, `/api/vcs/*`, `/api/workspace/bootstrap`, `/api/auth/login`) `await container.ensureReady()` and `await` async `VcsService` calls.
