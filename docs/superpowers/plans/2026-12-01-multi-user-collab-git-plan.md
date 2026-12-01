# Multi-User Collaboration & UI Git Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the single-user Car-Rec Prompt Studio into a multi-user collaborative platform with username login, single-device mutual eviction, 60-minute idle auto-logout, cross-device realtime workspace & encrypted API key roaming, UI-only Git version control, tiered main-branch governance, and live/offline main-branch update notifications.

**Architecture:** Modular Monolith inside Next.js App Router (`runtime = "nodejs"`), organized into five bounded contexts (`identity-session`, `workspace-sync`, `version-control`, `governance`, `realtime-notification`) behind hexagonal Port interfaces. Write transactions execute synchronously via `node:sqlite` (`WAL` + `BEGIN IMMEDIATE` + fixed global table lock order) with Transactional Outbox event emission after `COMMIT` to drive SSE push and dual-cursor notifications.

**Tech Stack:** Next.js 16 App Router (`runtime = "nodejs"`), React 19, TypeScript 5.9, Node.js 24 built-in `node:sqlite` (`DatabaseSync`), `node:crypto` (AES-256-GCM & SHA-256), Zod 4, CodeMirror 6, shadcn/ui + Tailwind CSS, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-01-multi-user-collab-git-design.md`

## Global Constraints

- Database writes MUST use `BEGIN IMMEDIATE` with `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`, `PRAGMA foreign_keys = ON`.
- Zero `await`, `fetch`, LLM calls, or blocking file I/O inside SQLite write transactions.
- Multi-table write transactions MUST follow topological order: `users → user_sessions → role_upgrade_requests → governance_audit_logs → vcs_blobs → vcs_commits → vcs_branches → vcs_merge_requests → user_branch_drafts → user_workspace_states → user_provider_secrets → comparison_groups / experiment_runs → notifications → user_notification_cursors → domain_events`.
- Domain events are persisted in-transaction (`notifications` / `domain_events`) and published to `EventBus` ONLY AFTER `COMMIT` succeeds inside an isolated `try/catch`.
- Personal API keys are encrypted via `SecretCipher` (`AES-256-GCM`, `v1:<iv>:<tag>:<cipher>`) and NEVER sent back to browsers in plaintext; custom `baseUrl` still rejects borrowing `.env` default keys (`CUSTOM_BASE_URL_REQUIRES_KEY`).
- `main` branch is protected read-only for all roles (`branch_editor` and `main_maintainer`); merges into `main` always create non-fast-forward 2-parent commits.
- SSE keepalive (`25_000` ms) and `/api/providers/models` MUST NOT extend `user_sessions.expires_at`.
- Constants: `WORKSPACE_AUTOSAVE_DEBOUNCE_MS = 600`, `ACTIVITY_HEARTBEAT_INTERVAL_MS = 60_000`, `SESSION_SWEEP_INTERVAL_MS = 60_000`, `SSE_HEARTBEAT_INTERVAL_MS = 25_000`, `MAX_SSE_CONNECTIONS_PER_SESSION = 4`, `MAX_WORKSPACE_STATE_BYTES = 4_194_304`, `LIVE_RAW_RESPONSE_CACHE_CHARS = 65_536`, `LOGOUT_FLUSH_TIMEOUT_MS = 3_000`, `SQLITE_BUSY_TIMEOUT_MS = 5_000`, `DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS = 3600`, `SESSION_COOKIE_NAME = "studio_session"`.
- Node built-in SQLite must be loaded via `process.getBuiltinModule?.("node:sqlite")` to stay Next.js bundler compatible.

## Review Focus

1. Case/whitespace-variant login (`"  Alice  "` vs `"alice"`) normalizes to the same `username_key`, evicts the prior session, and does not trigger duplicate starter-branch creation or unique constraint errors (tested in Task 2).
2. Saving provider overrides with an existing encrypted key while changing only `baseUrl` or `customModels` (`keepExistingKey: true`) preserves the stored ciphertext without falsely raising `CUSTOM_BASE_URL_REQUIRES_KEY` (tested in Task 6).
3. Three-way merge where one side edits a `.md` Skill and the other side deletes the same `.md` Skill detects a `modify-delete` conflict instead of crashing or silently dropping edits, and allows resolving to keep or delete (tested in Task 3).
4. First-time user starter branch creation (`work/<username>`) allocates a non-colliding suffix (`work/<username>-2`) atomically inside the login transaction if another user already created `work/<username>` (tested in Task 2 & Task 3).
5. Editing rapidly while an autosave request is in flight and immediately clicking Logout causes `SyncOutbox` to coalesce pending changes, send a follow-up save with the returned `revision`, and wait for persistence before calling `/api/auth/logout` (tested in Task 8).

---

### Task 1: Shared Infrastructure (Errors, Cipher, EventBus, SQLite WAL UnitOfWork, Migrations)

**Files:**
- Modify: `src/lib/constants.ts:1-10`
- Create: `src/shared/errors.ts`
- Create: `src/shared/event-bus.ts`
- Create: `src/shared/secret-cipher.ts`
- Create: `src/shared/sqlite-db.ts`
- Test: `tests/shared-infra.test.ts`

**Interfaces:**
- Consumes: `src/lib/constants.ts`
- Produces:
  - `AppError`, `AppErrorCode` (`src/shared/errors.ts`)
  - `DomainEvent`, `EventBus`, `InMemoryEventBus` (`src/shared/event-bus.ts`)
  - `SecretCipher`, `Aes256GcmCipher`, `resolveAppSecretKey` (`src/shared/secret-cipher.ts`)
  - `UnitOfWork`, `SqliteDatabaseManager`, `openSqliteDatabase`, `runMigrations` (`src/shared/sqlite-db.ts`)

- [ ] **Step 1: Write the failing test `tests/shared-infra.test.ts`**

Test assertions to include:
- `Aes256GcmCipher`: encrypts `"sk-proj-1234567890"` into `"v1:..."`, decrypts back identically; `maskKey("sk-proj-1234567890")` returns `"sk-****7890"` and `maskKey("abcd")` returns `"****"`; fails with `CIPHER_UNAVAILABLE` in production when `APP_SECRET_KEY` is missing; auto-creates `data/.secret.key` with mode `0o600` in non-production.
- `InMemoryEventBus`: delivers events to multiple handlers and isolates a throwing handler so subsequent handlers still run.
- `SqliteDatabaseManager`: enables `journal_mode = wal` and `foreign_keys = 1`; `runInWriteTransaction` executes `BEGIN IMMEDIATE`, rolls back on throw, rejects nested re-entrant write transactions, and rejects async (`Promise`-returning) callbacks.
- `runMigrations`: creates all 15 tables idempotently; migrates a legacy `comparison_groups` (where `input_hash` was PRIMARY KEY without `id`) and `experiment_runs` (without `group_id`) preserving all rows with `id = input_hash`, `owner_user_id = 'legacy'`, `branch_name = 'main'`, `group_id = group_hash`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/shared-infra.test.ts`
Expected: FAIL with module not found errors for `@/shared/*`.

- [ ] **Step 3: Add collaboration constants to `src/lib/constants.ts` and implement `src/shared/errors.ts`, `src/shared/event-bus.ts`, `src/shared/secret-cipher.ts`, `src/shared/sqlite-db.ts`**

- `src/lib/constants.ts`: export `SESSION_COOKIE_NAME = "studio_session"`, `DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS = 3600`, `WORKSPACE_AUTOSAVE_DEBOUNCE_MS = 600`, `ACTIVITY_HEARTBEAT_INTERVAL_MS = 60_000`, `SESSION_SWEEP_INTERVAL_MS = 60_000`, `SSE_HEARTBEAT_INTERVAL_MS = 25_000`, `MAX_SSE_CONNECTIONS_PER_SESSION = 4`, `MAX_WORKSPACE_STATE_BYTES = 4_194_304`, `LIVE_RAW_RESPONSE_CACHE_CHARS = 65_536`, `LOGOUT_FLUSH_TIMEOUT_MS = 3_000`, `SQLITE_BUSY_TIMEOUT_MS = 5_000`.
- `src/shared/errors.ts`: `AppError` extending `Error` with `code: AppErrorCode`, `status: number`, `detail?: string`, `data?: Record<string, unknown>`, plus `isAppError(err)`.
- `src/shared/event-bus.ts`: typed `DomainEvent` union (`UserLoggedInEvent`, `SessionEvictedEvent`, `SessionExpiredEvent`, `MainBranchUpdatedEvent`, `MergeRequestUpdatedEvent`, `RoleChangedEvent`) and `InMemoryEventBus`.
- `src/shared/secret-cipher.ts`: `Aes256GcmCipher` deriving a 32-byte key via SHA-256 of master secret; `v1:<ivHex>:<authTagHex>:<ciphertextHex>`; throws `AppError("CIPHER_UNAVAILABLE", ..., 500)` when unavailable or tampered.
- `src/shared/sqlite-db.ts`: `openSqliteDatabase(dbPath)` + `SqliteDatabaseManager` (`runInWriteTransaction` tracking `inWriteTx` boolean, inspecting return value for thenable/Promise and rolling back if async, catching `SQLITE_BUSY` as `DB_BUSY_RETRY` 503) + `runMigrations(db)` creating all 15 tables (Spec Table 6) including partial unique index `idx_role_upgrade_pending_user ON role_upgrade_requests(user_id) WHERE status = 'pending'` and legacy `comparison_groups` migration.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/shared-infra.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/lib/constants.ts src/shared/errors.ts src/shared/event-bus.ts src/shared/secret-cipher.ts src/shared/sqlite-db.ts tests/shared-infra.test.ts
git commit -m "feat: add shared errors, cipher, event bus, and SQLite WAL migrations"
```

---

### Task 2: Identity & Single-Device Mutual Eviction Domain (`identity-session`)

**Files:**
- Create: `src/modules/identity-session/domain/models.ts`
- Create: `src/modules/identity-session/domain/ports.ts`
- Create: `src/modules/identity-session/infrastructure/sqlite-session-store.ts`
- Create: `src/modules/identity-session/application/identity-service.ts`
- Test: `tests/identity-session.test.ts`

**Interfaces:**
- Consumes: `AppError`, `EventBus`, `SqliteDatabaseManager`, `SESSION_COOKIE_NAME`, `DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS`
- Produces:
  - `UserRole` (`"branch_editor" | "main_maintainer"`), `UserRecord`, `SessionRecord`, `validateUsername(raw: string): { displayName: string; usernameKey: string }`, `parseDeviceLabel(ua?: string | null): string`
  - `SessionStore`, `AuthProvider`, `TrustUsernameAuthProvider`
  - `IdentityService` (`login`, `relogin`, `authenticateToken`, `heartbeat`, `logout`, `sweepExpiredSessions`, `getUserById`, `listUsers`)

- [ ] **Step 1: Write the failing test `tests/identity-session.test.ts`**

Test assertions to include:
- Username normalization & validation: rejects empty/1-char/33-char/slash/dot-only names (`INVALID_USERNAME`); maps `"  Alice  "` and `"alice"` to the same user while updating or preserving `displayName`.
- Initial maintainer bootstrap: when `INITIAL_MAIN_MAINTAINERS` is empty, first user becomes `main_maintainer` and second becomes `branch_editor`; when `INITIAL_MAIN_MAINTAINERS="bob"` is set, `"alice"` is `branch_editor` and `"Bob"` is `main_maintainer`.
- Single-device mutual eviction & concurrent login: logging in on Device B increments `users.session_epoch`, marks Device A's session `evicted`, emits `SessionEvictedEvent` after commit, and causes `authenticateToken(tokenA)` to throw `SESSION_EVICTED`; calling `relogin` on Device A flips `active_session_id` back and evicts Device B.
- Case/whitespace login (`"  Alice  "` vs `"alice"`) invokes `onUserProvisionInTx` cleanly without duplicate starter branch failure (Review Focus #1 & #4).
- 60-minute sliding idle expiration: `authenticateToken(token, { touchActivity: false })` does NOT extend `expires_at`; `touchActivity: true` and `heartbeat` extend `expires_at`; advancing clock past 3600s causes `sweepExpiredSessions` to mark `expired`, emit `SessionExpiredEvent`, and `authenticateToken` to throw `SESSION_EXPIRED`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/identity-session.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `identity-session` domain, SQLite store, and application service**

Implement `models.ts`, `ports.ts`, `sqlite-session-store.ts`, and `identity-service.ts` strictly obeying single `BEGIN IMMEDIATE` transaction per login/relogin/logout/sweep, SHA-256 `token_hash` storage, `domain_events` outbox insertion in-transaction, and post-commit `EventBus.publish`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/identity-session.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/identity-session tests/identity-session.test.ts
git commit -m "feat: implement identity-session single-device eviction and idle timeout"
```

---

### Task 3: Content-Addressed Version Control, Myers Diff & 3-Way Merge (`version-control`)

**Files:**
- Create: `src/modules/version-control/domain/models.ts`
- Create: `src/modules/version-control/domain/diff-merge.ts`
- Create: `src/modules/version-control/infrastructure/sqlite-vcs-repository.ts`
- Create: `src/modules/version-control/infrastructure/main-skill-disk-mirror.ts`
- Create: `src/modules/version-control/application/vcs-service.ts`
- Test: `tests/version-control.test.ts`

**Interfaces:**
- Consumes: `sha256Hex` (`src/lib/prompt-engine.ts`), `DEFAULT_STAGE1_INPUTS`, `DEFAULT_STAGE2_PROMPT`, `DEFAULT_SKILLS` (`src/lib/presets.ts`), `normalizeSkillFileName` (`src/lib/server/skill-repository.ts`), `MAX_SKILL_FILE_BYTES`, `AppError`, `EventBus`, `SqliteDatabaseManager`
- Produces:
  - `WorkspaceAssetSnapshot`, `BranchRuntimeState`, `VcsCommit`, `VcsBranchSummary`, `VcsMergeRequest`, `SnapshotDiff`, `MergeConflictItem`, `ConflictResolutionChoice`
  - `computeAssetBlobHash`, `computeLineDiff`, `diffAssetSnapshots`, `threeWayMergeSnapshots`, `applyConflictResolutions`
  - `VcsService` (`ensureMainInitialized`, `ensurePersonalStarterBranchInTx`, `listBranches`, `createBranch`, `deleteBranch`, `getEffectiveBranchView`, `saveBranchDraft`, `discardBranchDraft`, `commitBranchDraft`, `syncBranchHead`, `syncMainIntoBranch`, `diffCommitsOrWorking`, `listCommits`, `createMergeRequest`, `closeMergeRequest`, `mergeIntoMain`, `revertCommitOnBranch`, `listSkillsForBranch`, `getSkillForBranch`, `saveSkillForBranch`, `deleteSkillForBranch`, `matchSkillForBranch`)

- [ ] **Step 1: Write the failing test `tests/version-control.test.ts`**

Test assertions to include:
- `diffAssetSnapshots` & `threeWayMergeSnapshots`: detects field & skill diffs; auto-merges disjoint changes and identical edits; flags `modify-modify` and `modify-delete` Skill conflicts (Review Focus #3) and resolves them cleanly via `applyConflictResolutions`.
- `ensureMainInitialized` & `ensurePersonalStarterBranchInTx`: initializes `main` `C0` from default skills/presets; creates `work/alice`, and allocates `work/alice-2` when `work/alice` already exists (Review Focus #4).
- Protected `main` & branch draft isolation: rejects committing or saving asset draft on `main` (`PROTECTED_BRANCH`) while allowing branch switching with independent `user_branch_drafts` and per-branch `runtimeState` preserved.
- `BRANCH_HEAD_CONFLICT` & `syncBranchHead`: two users editing the same branch — first commit succeeds, second gets `BRANCH_HEAD_CONFLICT`, calls `syncBranchHead` to 3-way merge onto their draft, then commits cleanly.
- `syncMainIntoBranch` & `mergeIntoMain`: rejects dirty draft with `DIRTY_DRAFT_REQUIRES_COMMIT` unless `autoCommitMessage` or `discardDraft` is set; allows behind-`main` MR without conflicts and auto-merges with 2-parent non-fast-forward commit; rejects behind-`main` MR with conflicts (`MERGE_CONFLICT`); checks `users.role === 'main_maintainer'` and `expectedMainHeadCommitId` CAS inside write transaction; writes `notifications` row in same transaction and emits `MainBranchUpdatedEvent` after commit.
- `deleteBranch`: rejects deleting `main`, non-creator (unless `main_maintainer`), or branch currently active/drafted by another user (`BRANCH_IN_USE`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/version-control.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `version-control` domain, diff/merge engine, SQLite repository, disk mirror, and `VcsService`**

Ensure `MainSkillDiskMirror` serializes writes into a sequential queue using temp file + `fs.renameSync` only when `SYNC_MAIN_SKILLS_TO_DISK === "true"`, and runs strictly outside database transactions.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/version-control.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/version-control tests/version-control.test.ts
git commit -m "feat: implement content-addressed VCS, Myers diff, and LCA 3-way merge"
```

---

### Task 4: Tiered Governance & Audit Domain (`governance`)

**Files:**
- Create: `src/modules/governance/domain/models.ts`
- Create: `src/modules/governance/infrastructure/sqlite-governance-repository.ts`
- Create: `src/modules/governance/application/governance-service.ts`
- Test: `tests/governance.test.ts`

**Interfaces:**
- Consumes: `UserRole`, `AppError`, `EventBus`, `SqliteDatabaseManager`
- Produces:
  - `RoleCapability`, `ROLE_CAPABILITIES`, `hasCapability(role, cap)`, `RoleUpgradeRequest`, `GovernanceAuditLog`
  - `GovernanceService` (`listMembersAndRequests`, `submitUpgradeRequest`, `reviewUpgradeRequest`, `setMemberRole`, `listAuditLogs`)

- [ ] **Step 1: Write the failing test `tests/governance.test.ts`**

Test assertions to include:
- `ROLE_CAPABILITIES`: verifies `main_maintainer` capabilities are a strict superset of `branch_editor` (`canEditMain` true only for `main_maintainer`, all branch permissions true for both).
- Upgrade request lifecycle: `branch_editor` submits request, duplicate pending request throws `PENDING_REQUEST_EXISTS`, `main_maintainer` approves -> updates `users.role`, writes `governance_audit_logs`, emits `RoleChangedEvent`.
- Last-maintainer invariant & TOCTOU guard: non-maintainer calling `reviewUpgradeRequest` or `setMemberRole` throws `FORBIDDEN_MAIN_ROLE`; revoking role when only 1 `main_maintainer` remains throws `LAST_MAINTAINER_PROTECTED`; when 2 maintainers exist, revoking one succeeds.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/governance.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `governance` domain, SQLite repository, and `GovernanceService`**

All role checks and maintainer-count checks MUST happen inside `runInWriteTransaction` before updating `users.role`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/governance.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/governance tests/governance.test.ts
git commit -m "feat: implement tiered main-branch governance and audit log"
```

---

### Task 5: Realtime Notifications & SSE Hub Domain (`realtime-notification`)

**Files:**
- Create: `src/modules/realtime-notification/domain/models.ts`
- Create: `src/modules/realtime-notification/infrastructure/sqlite-notification-repository.ts`
- Create: `src/modules/realtime-notification/infrastructure/sse-hub.ts`
- Create: `src/modules/realtime-notification/application/notification-service.ts`
- Test: `tests/realtime-notification.test.ts`

**Interfaces:**
- Consumes: `AppError`, `EventBus`, `SqliteDatabaseManager`, `MAX_SSE_CONNECTIONS_PER_SESSION`, `SSE_HEARTBEAT_INTERVAL_MS`
- Produces:
  - `NotificationRecord`, `NotificationCursorState`, `SseServerEvent`
  - `NotificationService` (`listNotifications`, `getPendingPopupUpdates`, `ackLive`, `ackPopup`, `ackSeen`, `listDomainEventsSince`)
  - `SseHub` (`attachEventBus`, `openStream`, `getActiveConnectionCount`, `closeAll`)

- [ ] **Step 1: Write the failing test `tests/realtime-notification.test.ts`**

Test assertions to include:
- Dual-cursor logic: inserting a `notifications` row by actor Bob leaves Alice with `unreadCount = 1` and `pendingPopupUpdates.length = 1`, while Bob's own `last_popup_ack_seq` does not trigger a popup for Bob; Alice calling `ackLive(seq)` clears `pendingPopupUpdates` while keeping `unreadCount = 1`; calling `ackSeen(seq)` clears `unreadCount = 0`.
- `SseHub`: pushes `main_updated`, `role_changed`, `session_evicted`, and `session_expired` frames to targeted or broadcast streams; enforces `MAX_SSE_CONNECTIONS_PER_SESSION = 4` by closing the oldest stream on the 5th connection; replays missed `domain_events` when `Last-Event-ID` is supplied; removes closed streams cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/realtime-notification.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `realtime-notification` domain, repository, `SseHub`, and `NotificationService`**

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/realtime-notification.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/realtime-notification tests/realtime-notification.test.ts
git commit -m "feat: implement dual-cursor notifications and SSE hub"
```

---

### Task 6: Workspace Sync, Encrypted Provider Secrets, Multi-User Experiments & AppContainer

**Files:**
- Modify: `src/types/studio.ts`
- Modify: `src/lib/server/experiment-repository.ts`
- Create: `src/modules/workspace-sync/domain/models.ts`
- Create: `src/modules/workspace-sync/infrastructure/sqlite-workspace-repository.ts`
- Create: `src/modules/workspace-sync/application/workspace-service.ts`
- Create: `src/shared/app-container.ts`
- Test: `tests/workspace-sync.test.ts`

**Interfaces:**
- Consumes: `SqliteDatabaseManager`, `SecretCipher`, `EventBus`, `IdentityService`, `VcsService`, `GovernanceService`, `NotificationService`, `SseHub`, `MAX_WORKSPACE_STATE_BYTES`, `LIVE_RAW_RESPONSE_CACHE_CHARS`, `SESSION_SWEEP_INTERVAL_MS`
- Produces:
  - Extended `RequestContext` & `ComparisonGroup` in `src/types/studio.ts`
  - Updated `SqliteExperimentRepository` supporting `scope: "mine" | "branch" | "team"`, `branchName`, `baseCommitId`, `ownerUserId`, while preserving compatibility with `tests/experiment-repository.test.ts`
  - `WorkspaceService` (`getBootstrapPayload`, `saveWorkspaceState`, `listUserProviderConfigs`, `saveUserProviderConfig`, `resolveServerUserCredentials`)
  - `AppContainer`, `createAppContainer`, `getAppContainer` (`src/shared/app-container.ts`)

- [ ] **Step 1: Write the failing test `tests/workspace-sync.test.ts`**

Test assertions to include:
- Optimistic lock & stale evicted session protection: saving workspace state with mismatched `sessionId` fails with `SESSION_EVICTED`; saving with stale `expectedRevision` fails with `WORKSPACE_REVISION_CONFLICT` and includes current `revision`; valid save truncates `stage2Runs[i].rawResponse` beyond `65_536` chars and rejects payloads `> 4_194_304` bytes.
- Provider secret persistence & `keepExistingKey: true` (Review Focus #2): saving an `apiKey` stores ciphertext and returns only `{ hasUserKey: true, keyMask }`; updating only `baseUrl` or `customModels` with `keepExistingKey: true` preserves the encrypted key and passes `resolveServerUserCredentials` without throwing `CUSTOM_BASE_URL_REQUIRES_KEY`; setting `baseUrl` when neither new key nor stored key exists throws `CUSTOM_BASE_URL_REQUIRES_KEY`.
- Multi-user `ComparisonGroup` isolation: Alice and Bob saving identical `inputHash` on `work/alice` and `work/bob` create distinct groups rather than overwriting each other; `scope: "mine"` returns only owner's groups while `scope: "team"` returns all.
- Concurrent `Promise.all` stress test across login, workspace save, branch commit, and governance role update: 24 interleaved concurrent calls complete with zero `SQLITE_BUSY` deadlocks and consistent invariants.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/workspace-sync.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Update `src/types/studio.ts`, `src/lib/server/experiment-repository.ts`, and implement `workspace-sync` + `src/shared/app-container.ts`**

Keep `SqliteExperimentRepository` constructor compatible with standalone DB paths (`runMigrations(this.db)` inside `initSchema`) so `tests/experiment-repository.test.ts` continues passing unchanged alongside the new multi-user queries.

- [ ] **Step 4: Run tests to verify both new and existing repository tests pass**

Run: `pnpm vitest run tests/workspace-sync.test.ts tests/experiment-repository.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/types/studio.ts src/lib/server/experiment-repository.ts src/modules/workspace-sync src/shared/app-container.ts tests/workspace-sync.test.ts
git commit -m "feat: implement workspace sync, encrypted provider secrets, and app container"
```

---

### Task 7: Next.js Collaboration API Routes & Existing Route Upgrades

**Files:**
- Modify: `src/lib/server/request-context.ts`
- Modify: `src/lib/server/api-response.ts`
- Create: `src/app/api/auth/login/route.ts`, `relogin/route.ts`, `logout/route.ts`, `session/route.ts`, `heartbeat/route.ts`
- Create: `src/app/api/workspace/bootstrap/route.ts`, `state/route.ts`
- Create: `src/app/api/vcs/branches/route.ts`, `branches/[name]/draft/route.ts`, `branches/[name]/commit/route.ts`, `branches/[name]/sync-head/route.ts`, `branches/[name]/sync-main/route.ts`, `branches/[name]/merge-to-main/route.ts`, `diff/route.ts`, `commits/route.ts`, `commits/[id]/revert/route.ts`, `merge-requests/route.ts`, `merge-requests/[id]/route.ts`, `merge-requests/[id]/merge/route.ts`
- Create: `src/app/api/governance/members/route.ts`, `members/[userId]/role/route.ts`, `upgrade-requests/route.ts`, `upgrade-requests/[id]/route.ts`
- Create: `src/app/api/notifications/route.ts`, `ack-live/route.ts`, `ack-popup/route.ts`, `ack-seen/route.ts`
- Create: `src/app/api/events/stream/route.ts`
- Modify: `src/app/api/providers/route.ts`, `providers/models/route.ts`, `run/stage1/route.ts`, `run/stage2/route.ts`, `skills/route.ts`, `skills/[name]/route.ts`, `skills/match/route.ts`, `experiments/route.ts`, `experiments/[id]/route.ts`, `experiments/groups/[hash]/route.ts`, `experiments/export/route.ts`, `presets/default/route.ts`
- Test: `tests/api-collab-routes.test.ts`

**Interfaces:**
- Consumes: `getAppContainer`, `AppError`, `SESSION_COOKIE_NAME`, `resolveProviderCredentials` (`src/lib/server/llm-gateway.ts`)
- Produces:
  - `requireRequestContext(request, options?: { touchActivity?: boolean; requireRole?: UserRole })`
  - `handleRouteError(err)` (`src/lib/server/api-response.ts`)
  - All collaboration & upgraded studio HTTP + SSE endpoints with `export const runtime = "nodejs"`

- [ ] **Step 1: Write the failing test `tests/api-collab-routes.test.ts`**

Test assertions to include:
- Unauthenticated `GET /api/workspace/bootstrap` returns HTTP 401 `AUTH_REQUIRED`.
- `POST /api/auth/login` sets `HttpOnly` `studio_session` cookie; second login evicts first cookie so first cookie receives HTTP 401 `SESSION_EVICTED`.
- `PUT /api/providers` encrypts keys and `GET /api/providers` returns only `keyMask` (`hasUserKey: true`), never the plaintext key.
- `GET /api/skills`, `POST /api/skills`, `GET /api/skills/match` operate against the user's current branch/draft and reject writes on `main` with HTTP 403 `PROTECTED_BRANCH`.
- `POST /api/vcs/merge-requests/[id]/merge` rejects `branch_editor` with HTTP 403 `FORBIDDEN_MAIN_ROLE`, allows `main_maintainer`, and emits notification visible on offline user's next `GET /api/auth/session`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/api-collab-routes.test.ts`
Expected: FAIL with missing exports/routes.

- [ ] **Step 3: Implement `requireRequestContext`, `handleRouteError`, all new API routes, and upgrade existing API routes**

Ensure `GET /api/events/stream` sets `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, passes `touchActivity: false`, and hooks `request.signal` abort cleanup.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/api-collab-routes.test.ts && pnpm typecheck`
Expected: PASS and exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/server/request-context.ts src/lib/server/api-response.ts src/app/api tests/api-collab-routes.test.ts
git commit -m "feat: add collaboration API routes and upgrade studio endpoints"
```

---

### Task 8: Client Single-Flight `SyncOutbox` & Session/Notification Modals

**Files:**
- Create: `src/lib/sync-outbox.ts`
- Create: `src/components/studio/login-screen.tsx`
- Create: `src/components/studio/session-evicted-dialog.tsx`
- Create: `src/components/studio/main-update-popup-dialog.tsx`
- Create: `src/components/studio/notification-popover.tsx`
- Test: `tests/sync-outbox.test.ts`

**Interfaces:**
- Consumes: `WORKSPACE_AUTOSAVE_DEBOUNCE_MS`, `LOGOUT_FLUSH_TIMEOUT_MS`
- Produces:
  - `SyncOutbox<TState>` (`scheduleDebounced`, `flushNow`, `flushBeforeLogout`, `freeze`, `resetRevision`, `getStatus`)
  - `LoginScreen`, `SessionEvictedDialog`, `MainUpdatePopupDialog`, `NotificationPopover`

- [ ] **Step 1: Write the failing test `tests/sync-outbox.test.ts`**

Test assertions to include:
- Coalesces rapid `scheduleDebounced` calls into 1 request after 600ms.
- In-flight coalescing + logout flush (Review Focus #5): when request #1 is in flight, queuing two edits and calling `flushBeforeLogout()` waits for request #1 (getting `revision = 2`), immediately sends coalesced request #2 with `expectedRevision = 2`, and resolves only after request #2 finishes.
- Retries once automatically on `WORKSPACE_REVISION_CONFLICT` using server's `currentRevision`.
- Freezes queue immediately on `SESSION_EVICTED` / `SESSION_EXPIRED` and invokes `onAuthInvalidated`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/sync-outbox.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `SyncOutbox`, `LoginScreen`, `SessionEvictedDialog`, `MainUpdatePopupDialog`, and `NotificationPopover`**

`SessionEvictedDialog` uses `AlertDialog` with `onEscapeKeyDown={(e) => e.preventDefault()}` and no close button, exposing only「登出」and「重新登录」actions.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/sync-outbox.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sync-outbox.ts src/components/studio/login-screen.tsx src/components/studio/session-evicted-dialog.tsx src/components/studio/main-update-popup-dialog.tsx src/components/studio/notification-popover.tsx tests/sync-outbox.test.ts
git commit -m "feat: add single-flight SyncOutbox and session/notification UI components"
```

---

### Task 9: Git Collab Sheet, Conflict Resolver, Governance Sheet & TopBar/Provider/Comparison Upgrades

**Files:**
- Create: `src/lib/collab-ui-helpers.ts`
- Create: `src/components/studio/git-collab-sheet.tsx`
- Create: `src/components/studio/conflict-resolver-dialog.tsx`
- Create: `src/components/studio/governance-sheet.tsx`
- Modify: `src/components/studio/top-bar.tsx`
- Modify: `src/components/studio/provider-config-sheet.tsx`
- Modify: `src/components/studio/comparison-panel.tsx`
- Test: `tests/collab-ui-helpers.test.ts`

**Interfaces:**
- Consumes: `ConflictResolverDialog`, `NotificationPopover`, `CodeEditor`, `RemoteModelsMap`
- Produces:
  - `buildProviderSavePayload`, `hasLegacyLocalOverrides`, `formatBranchBadgeSummary` (`src/lib/collab-ui-helpers.ts`)
  - `GitCollabSheet` (4 tabs: 分支管理 / 当前改动 / 提交历史 / 合并请求)
  - `ConflictResolverDialog` (3-pane Base/Ours/Theirs + CodeMirror custom merge editor)
  - `GovernanceSheet` (members table, upgrade request form, approval queue, direct role toggle with last-maintainer disable guard)
  - Upgraded `TopBar` (56px `h-14`, branch pill, `NotificationPopover`, role badge, username, adjacent「登出」button), `ProviderConfigSheet` (key mask + `keepExistingKey` + one-click localStorage migration), `ComparisonPanel` (`mine`/`branch`/`team` filter + owner/branch badges)

- [ ] **Step 1: Write the failing test `tests/collab-ui-helpers.test.ts`**

Test assertions to include:
- `buildProviderSavePayload`: emits `keepExistingKey: true` when an existing masked key wasn't retyped, emits `{ apiKey, clearKey: false }` when a new key is entered, and emits `{ clearKey: true }` when explicitly cleared.
- `hasLegacyLocalOverrides`: detects non-empty legacy `car_rec_provider_overrides_v1` entries only when server has no configured user keys.
- `formatBranchBadgeSummary`: formats dirty count and behind-main count labels accurately.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/collab-ui-helpers.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `collab-ui-helpers.ts`, the 3 collaboration sheets/dialogs, and update `top-bar.tsx`, `provider-config-sheet.tsx`, `comparison-panel.tsx`**

- [ ] **Step 4: Run test & typecheck**

Run: `pnpm vitest run tests/collab-ui-helpers.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/collab-ui-helpers.ts src/components/studio/git-collab-sheet.tsx src/components/studio/conflict-resolver-dialog.tsx src/components/studio/governance-sheet.tsx src/components/studio/top-bar.tsx src/components/studio/provider-config-sheet.tsx src/components/studio/comparison-panel.tsx tests/collab-ui-helpers.test.ts
git commit -m "feat: add Git collaboration UI, conflict resolver, governance sheet, and topbar upgrades"
```

---

### Task 10: Full `StudioWorkspace` Integration, End-to-End Tests & Production Build

**Files:**
- Modify: `src/components/studio/studio-workspace.tsx`
- Modify: `src/components/studio/stage1-panel.tsx`
- Modify: `src/components/studio/skill-library-sheet.tsx`
- Modify: `.env.example`
- Modify: `CHANGELOG.md`
- Test: `tests/workspace-integration.test.ts`

**Interfaces:**
- Consumes: All modules, API routes, `SyncOutbox`, `LoginScreen`, `SessionEvictedDialog`, `MainUpdatePopupDialog`, `GitCollabSheet`, `ConflictResolverDialog`, `GovernanceSheet`, `TopBar`, `ProviderConfigSheet`, `ComparisonPanel`
- Produces: Complete end-to-end authenticated collaborative `StudioWorkspace` with SSE live stream, 60s activity heartbeat, 60m local idle guard, `visibilitychange`/`pagehide` `keepalive` sync, branch switching & read-only `main` guard, and multi-user integration test coverage.

- [ ] **Step 1: Write the failing test `tests/workspace-integration.test.ts`**

Test assertions to include:
- Full multi-user end-to-end workflow against real isolated `AppContainer`:
  1. Alice logs in first (becomes `main_maintainer`, starts on `work/alice`), configures an encrypted OpenAI key and custom model, updates Stage 1 prompt and workspace state, then logs in from Phone -> PC session evicted, Phone resumes exact state & encrypted key without plaintext leak.
  2. Bob logs in (becomes `branch_editor`, starts on `work/bob`), edits `充电规划域.md` Skill, commits, submits upgrade request and MR.
  3. Alice approves Bob's upgrade request (`RoleChangedEvent` emitted), Alice merges Bob's MR into `main` (`MainBranchUpdatedEvent` emitted, `notifications` created).
  4. Online Charlie receives `ack-live` keeping unread count `1`; offline Alice's second device or offline Bob (after next change by Alice) sees `pendingPopupUpdates` on next login until `ackPopup`.
  5. Divergent edits on the same field by two branches trigger `ConflictResolverDialog` data (`MERGE_CONFLICT`) when syncing `main`, and resolving completes clean merge into `main`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/workspace-integration.test.ts`
Expected: FAIL before final wiring / assertions.

- [ ] **Step 3: Wire `StudioWorkspace`, read-only `main` guards in `Stage1Panel` & `SkillLibrarySheet`, `.env.example`, and `CHANGELOG.md`**

Ensure `StudioWorkspace`:
- Checks `/api/auth/session` + `/api/workspace/bootstrap` on mount; renders `LoginScreen` when unauthenticated.
- Connects `EventSource("/api/events/stream")` when authenticated; handles `session_evicted`, `session_expired`, `main_updated` (banner + `ack-live`), `role_changed`, `mr_updated`.
- Sends 60s-throttled `/api/auth/heartbeat` on user interaction (`keydown`, `pointerdown`, `scroll`) plus local 60-minute idle timer fallback.
- Wires `SyncOutbox` for both global workspace state and per-branch draft + runtime state, plus `visibilitychange` / `pagehide` `keepalive` flush and pre-logout flush.
- Syncs theme (`next-themes`) and font size (`FontSizeProvider`) from server `uiPreferences` across devices.

- [ ] **Step 4: Run full verification suite**

Run: `pnpm typecheck && pnpm test && pnpm build`
Expected: `tsc --noEmit` exits 0, all Vitest files pass, `next build` succeeds cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/components/studio/studio-workspace.tsx src/components/studio/stage1-panel.tsx src/components/studio/skill-library-sheet.tsx .env.example CHANGELOG.md tests/workspace-integration.test.ts
git commit -m "feat: integrate full collaborative workspace, SSE sync, and E2E tests"
```
