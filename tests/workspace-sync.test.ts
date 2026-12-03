import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { computeStage2InputHash } from "@/lib/prompt-engine";
import { createAppContainer } from "@/shared/app-container";
import { AppError } from "@/shared/errors";
import type { Stage1Output, Stage2Inputs, Stage2Output } from "@/types/studio";

describe("workspace-sync and app-container", () => {
  let tmpDir: string;
  let dbPath: string;
  let skillsDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ws-sync-"));
    dbPath = path.join(tmpDir, "studio.db");
    skillsDir = path.join(tmpDir, "skills");
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, "充电规划域.md"), "# 充电规划", "utf8");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces session & revision optimistic locking, truncates rawResponse >64KB, and rejects >4MB payloads", () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const loginA = container.identity.login({
        username: "Alice",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });
      const boot = container.workspace.getBootstrapPayload(loginA.user.id);
      expect(boot.workspaceState.activeBranch).toBe("work/alice");
      expect(boot.workspaceState.revision).toBe(1);

      const hugeRaw = "x".repeat(70_000);
      const saved = container.workspace.saveWorkspaceState({
        userId: loginA.user.id,
        sessionId: loginA.session.id,
        expectedRevision: 1,
        state: {
          ...boot.workspaceState,
          stage1Params: { temperature: 0.7 },
        },
        branchRuntimeState: {
          ...boot.branchView.runtimeState,
          stage2Runs: [
            {
              ok: true,
              slotId: "slot_ws_1",
              providerId: "openai",
              modelId: "gpt-4.1",
              params: { temperature: 0.2 },
              result: {
                thinking_process: "t",
                selected_tool: "tool",
                card_title: "title",
                card_body: "body",
                card_buttons: ["ok"],
                broadcast_text: "voice",
                urgency_level: "高",
                reminder_level: "强弹窗",
              },
              rawResponse: hugeRaw,
              latencyMs: 500,
              usage: null,
            },
          ],
        },
      });
      expect(saved.workspaceState.revision).toBe(2);
      expect(saved.workspaceState.stage1Params).toEqual({ temperature: 0.7 });
      const cachedRun = saved.branchView.runtimeState.stage2Runs[0];
      expect(cachedRun.ok).toBe(true);
      if (cachedRun.ok) {
        expect(cachedRun.rawResponse.length).toBeLessThanOrEqual(65_600);
        expect(cachedRun.rawResponse.length).toBeGreaterThan(65_000);
      }

      // Stale revision fails with WORKSPACE_REVISION_CONFLICT
      try {
        container.workspace.saveWorkspaceState({
          userId: loginA.user.id,
          sessionId: loginA.session.id,
          expectedRevision: 1,
          state: saved.workspaceState,
        });
        expect.unreachable("should throw WORKSPACE_REVISION_CONFLICT");
      } catch (err) {
        expect((err as AppError).code).toBe("WORKSPACE_REVISION_CONFLICT");
      }

      // Evicted session save fails with SESSION_EVICTED
      container.identity.login({
        username: "Alice",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });
      try {
        container.workspace.saveWorkspaceState({
          userId: loginA.user.id,
          sessionId: loginA.session.id,
          expectedRevision: 2,
          state: saved.workspaceState,
        });
        expect.unreachable("should throw SESSION_EVICTED");
      } catch (err) {
        expect((err as AppError).code).toBe("SESSION_EVICTED");
      }

      // Payload > 4MB fails
      const loginB = container.identity.login({ username: "Alice" });
      try {
        container.workspace.saveWorkspaceState({
          userId: loginB.user.id,
          sessionId: loginB.session.id,
          expectedRevision: 2,
          state: {
            ...saved.workspaceState,
            stage1Target: { providerId: "openai", modelId: "m".repeat(4_200_000) },
          },
        });
        expect.unreachable("should throw PAYLOAD_TOO_LARGE");
      } catch (err) {
        expect((err as AppError).code).toBe("PAYLOAD_TOO_LARGE");
      }
    } finally {
      container.close();
    }
  });

  it("encrypts personal provider keys, masks responses, and preserves keepExistingKey across baseUrl/model updates", () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const login = container.identity.login({
        username: "Alice",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });

      const saved = container.workspace.saveUserProviderConfig(login.user.id, {
        openai: {
          apiKey: "sk-user-secret-998877",
          customModels: ["gpt-4.1"],
        },
      });
      const openaiInfo = saved.find((p) => p.id === "openai")!;
      expect(openaiInfo.hasUserKey).toBe(true);
      expect(openaiInfo.keyMask).toBe("sk-****8877");
      expect(JSON.stringify(saved)).not.toContain("sk-user-secret-998877");

      // Update baseUrl and customModels with keepExistingKey: true (Review Focus #2)
      container.workspace.saveUserProviderConfig(login.user.id, {
        openai: {
          keepExistingKey: true,
          baseUrl: "https://internal-gateway.company.com/v1",
          customModels: ["gpt-4.1", "gpt-4.1-mini"],
        },
      });

      const resolved = container.workspace.resolveServerUserCredentials(login.user.id);
      expect(resolved.openai?.apiKey).toBe("sk-user-secret-998877");
      expect(resolved.openai?.baseUrl).toBe("https://internal-gateway.company.com/v1");

      // Setting custom baseUrl on a channel with NO stored key and NO new key throws CUSTOM_BASE_URL_REQUIRES_KEY
      try {
        container.workspace.saveUserProviderConfig(login.user.id, {
          deepseek: {
            keepExistingKey: true,
            baseUrl: "https://evil.example.com/v1",
            customModels: [],
          },
        });
        expect.unreachable("should throw CUSTOM_BASE_URL_REQUIRES_KEY");
      } catch (err) {
        expect((err as AppError).code).toBe("CUSTOM_BASE_URL_REQUIRES_KEY");
      }
    } finally {
      container.close();
    }
  });

  it("isolates comparison groups by owner & branch and handles concurrent Promise.all writes without SQLITE_BUSY", async () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const alice = container.identity.login({
        username: "Alice",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });
      const bob = container.identity.login({
        username: "Bob",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });

      const s1Out: Stage1Output = {
        thinking_process: "t",
        recommended_scene: "低电量补能",
        recommended_domain: "充电规划域",
      };
      const s2Inputs: Stage2Inputs = {
        stage1Result: s1Out,
        systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
        userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
        skillName: "充电规划域.md",
        skillContent: "# 充电",
        fenceData: DEFAULT_STAGE1_INPUTS.fenceData,
        dataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
        outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
      };
      const s2Out: Stage2Output = {
        thinking_process: "t2",
        selected_tool: "charge()",
        card_title: "充电提醒",
        card_body: "去充电",
        card_buttons: ["去"],
        broadcast_text: "请充电",
        urgency_level: "高",
        reminder_level: "强弹窗",
      };
      const hash = computeStage2InputHash(s2Inputs);

      await container.experiments.saveRuns(
        {
          tenantId: "default",
          workspaceId: "default",
          actorId: alice.user.id,
          userId: alice.user.id,
          username: alice.user.displayName,
          sessionId: alice.session.id,
          role: alice.user.role,
          roles: [alice.user.role],
        },
        {
          inputHash: hash,
          branchName: "work/alice",
          stage1Inputs: DEFAULT_STAGE1_INPUTS,
          stage1Output: s1Out,
          stage2Inputs: s2Inputs,
          runs: [
            {
              providerId: "openai",
              modelId: "gpt-4.1",
              params: { temperature: 0.2 },
              stage1Model: "openai:gpt-4.1",
              stage2Output: s2Out,
              renderedPrompt: { system: "s", user: "u", usedVariables: [], appendedVariables: [] },
              rawResponse: "{}",
              latencyMs: 300,
              usage: null,
            },
          ],
        },
      );

      await container.experiments.saveRuns(
        {
          tenantId: "default",
          workspaceId: "default",
          actorId: bob.user.id,
          userId: bob.user.id,
          username: bob.user.displayName,
          sessionId: bob.session.id,
          role: bob.user.role,
          roles: [bob.user.role],
        },
        {
          inputHash: hash,
          branchName: "work/bob",
          stage1Inputs: DEFAULT_STAGE1_INPUTS,
          stage1Output: s1Out,
          stage2Inputs: s2Inputs,
          runs: [
            {
              providerId: "deepseek",
              modelId: "deepseek-chat",
              params: { temperature: 0.2 },
              stage1Model: "deepseek:deepseek-chat",
              stage2Output: s2Out,
              renderedPrompt: { system: "s", user: "u", usedVariables: [], appendedVariables: [] },
              rawResponse: "{}",
              latencyMs: 250,
              usage: null,
            },
          ],
        },
      );

      const aliceMine = await container.experiments.listGroups("default", {
        scope: "mine",
        userId: alice.user.id,
      });
      const teamAll = await container.experiments.listGroups("default", { scope: "team" });
      expect(aliceMine).toHaveLength(1);
      expect(aliceMine[0].ownerUsername).toBe("Alice");
      expect(teamAll).toHaveLength(2);

      // Concurrent Promise.all stress across domains
      const ops = Array.from({ length: 24 }, (_, idx) =>
        Promise.resolve().then(() => {
          if (idx % 3 === 0) {
            container.identity.heartbeat(alice.rawToken);
          } else if (idx % 3 === 1) {
            container.vcs.saveSkillForBranch(
              bob.user.id,
              "work/bob",
              "充电规划域.md",
              `# 并发更新 ${idx}`,
            );
          } else {
            container.workspace.saveUserProviderConfig(alice.user.id, {
              deepseek: { apiKey: `sk-key-${idx}`, customModels: ["deepseek-chat"] },
            });
          }
        }),
      );
      await Promise.all(ops);
      expect(container.vcs.getSkillForBranch(bob.user.id, "work/bob", "充电规划域.md")).not.toBeNull();
    } finally {
      container.close();
    }
  });

  it("increments revision on switchBranch and rolls back saveWorkspaceState atomically on PROTECTED_BRANCH", () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const login = container.identity.login({
        username: "Alice",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });
      const before = container.workspace.getBootstrapPayload(login.user.id);
      const revBefore = before.workspaceState.revision;

      // switchBranch must increment revision & sync state_json.activeBranch
      const switched = container.workspace.switchBranch(login.user.id, "main");
      expect(switched.workspaceState.activeBranch).toBe("main");
      expect(switched.workspaceState.revision).toBe(revBefore + 1);

      // Stale pre-switch revision is rejected
      expect(() =>
        container.workspace.saveWorkspaceState({
          userId: login.user.id,
          sessionId: login.session.id,
          expectedRevision: revBefore,
          state: before.workspaceState,
        }),
      ).toThrowError(AppError);

      // Saving a modified branchSnapshot while on protected main must fail AND not advance revision
      expect(() =>
        container.workspace.saveWorkspaceState({
          userId: login.user.id,
          sessionId: login.session.id,
          expectedRevision: switched.workspaceState.revision,
          state: switched.workspaceState,
          branchSnapshot: {
            ...switched.branchView.snapshot,
            stage1SystemPrompt: "illegal-main-edit",
          },
        }),
      ).toThrowError(AppError);

      const afterFailedSave = container.workspace.getBootstrapPayload(login.user.id);
      expect(afterFailedSave.workspaceState.revision).toBe(switched.workspaceState.revision);
    } finally {
      container.close();
    }
  });

  it("isolates corrupted provider secrets (I1), truncates >4MB runtime before size check (I5), checks sessionId in switchBranch/providers (I2), and provides fast getActiveBranch (M1)", () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const login1 = container.identity.login({
        username: "Alice",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });
      expect(container.workspace.getActiveBranch(login1.user.id)).toBe("work/alice");

      // I1: Save healthy openai key & corrupt deepseek ciphertext directly in DB
      container.workspace.saveUserProviderConfig(
        login1.user.id,
        {
          openai: { apiKey: "sk-healthy-openai", customModels: ["gpt-4.1"] },
          deepseek: { apiKey: "sk-corrupt-me", customModels: ["deepseek-chat"] },
        },
        login1.session.id,
      );
      container.db
        .prepare("UPDATE user_provider_secrets SET api_key_ciphertext = 'v1:corrupted:data:bad' WHERE user_id = ? AND provider_id = 'deepseek'")
        .run(login1.user.id);

      const filteredCreds = container.workspace.resolveServerUserCredentials(
        login1.user.id,
        ["openai"],
      );
      expect(filteredCreds.openai?.apiKey).toBe("sk-healthy-openai");

      // I5: >4MB rawResponse + error rawContent truncates BEFORE MAX_WORKSPACE_STATE_BYTES check
      const boot = container.workspace.getBootstrapPayload(login1.user.id);
      const hugeRaw = "Z".repeat(4_500_000);
      const savedHuge = container.workspace.saveWorkspaceState({
        userId: login1.user.id,
        sessionId: login1.session.id,
        expectedRevision: boot.workspaceState.revision,
        state: boot.workspaceState,
        branchRuntimeState: {
          ...boot.branchView.runtimeState,
          stage1Error: {
            errorCode: "PARSE_ERROR",
            message: "bad json",
            rawContent: hugeRaw,
          },
          stage2Runs: [
            {
              ok: false,
              slotId: "slot_ws_fail_1",
              providerId: "openai",
              modelId: "gpt-4.1",
              params: { temperature: 0.2 },
              errorCode: "BAD_JSON",
              message: "err",
              rawContent: hugeRaw,
              latencyMs: 100,
            },
          ],
        },
      });
      expect(savedHuge.branchView.runtimeState.stage1Error?.rawContent?.length).toBeLessThanOrEqual(65_600);
      const run0 = savedHuge.branchView.runtimeState.stage2Runs[0];
      expect(run0.ok).toBe(false);
      if (!run0.ok) {
        expect(run0.rawContent?.length).toBeLessThanOrEqual(65_600);
      }

      // I2: Evicted sessionId rejected by switchBranch & saveUserProviderConfig
      container.identity.login({ username: "Alice" });
      expect(() =>
        container.workspace.switchBranch(login1.user.id, "main", login1.session.id),
      ).toThrowError(AppError);
      expect(() =>
        container.workspace.saveUserProviderConfig(
          login1.user.id,
          { openai: { apiKey: "sk-stolen" } },
          login1.session.id,
        ),
      ).toThrowError(AppError);
    } finally {
      container.close();
    }
  });

  it("normalizes legacy workspaceState without onboardingTour and persists tour completion across branch switches", () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const login = container.identity.login({
        username: "TourTester",
        onUserProvisionInTx: ({ user, isNewUser, nowIso }) => {
          container.provisionUserInTx({ user, isNewUser, nowIso });
        },
      });

      const initialBoot = container.workspace.getBootstrapPayload(login.user.id);
      expect(initialBoot.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "pending",
        updatedAt: null,
      });

      // Simulate a legacy DB row whose state_json lacks onboardingTour
      const legacyStateJson = JSON.stringify({
        activeBranch: initialBoot.workspaceState.activeBranch,
        revision: initialBoot.workspaceState.revision,
        stage1Target: null,
        stage1Params: { temperature: 0.3 },
        stage1Collapsed: false,
        stage2ParallelMode: false,
        stage2SingleTarget: null,
        stage2ParallelSlots: [],
        stage2SingleParams: { temperature: 0.3 },
        stage2Collapsed: false,
        comparisonUi: { selectedGroupId: null, scope: "mine", viewMode: "table" },
        uiPreferences: { theme: "dark", fontSize: "lg" },
      });
      container.db
        .prepare("UPDATE user_workspace_states SET state_json = ? WHERE user_id = ?")
        .run(legacyStateJson, login.user.id);

      const legacyBoot = container.workspace.getBootstrapPayload(login.user.id);
      expect(legacyBoot.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "pending",
        updatedAt: null,
      });
      expect(legacyBoot.workspaceState.uiPreferences).toEqual({
        theme: "dark",
        fontSize: "lg",
      });

      const completedAt = "2026-12-02T03:55:00.000Z";
      const saved = container.workspace.saveWorkspaceState({
        userId: login.user.id,
        sessionId: login.session.id,
        expectedRevision: legacyBoot.workspaceState.revision,
        state: {
          ...legacyBoot.workspaceState,
          onboardingTour: {
            version: 1,
            status: "completed",
            updatedAt: completedAt,
          },
        },
      });
      expect(saved.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "completed",
        updatedAt: completedAt,
      });

      const switched = container.workspace.switchBranch(
        login.user.id,
        "main",
        login.session.id,
      );
      expect(switched.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "completed",
        updatedAt: completedAt,
      });

      const reboot = container.workspace.getBootstrapPayload(login.user.id);
      expect(reboot.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "completed",
        updatedAt: completedAt,
      });

      // Saving onboardingTour directly while on protected main branch must succeed without PROTECTED_BRANCH
      const mainDismissedAt = "2026-12-02T04:10:00.000Z";
      const savedOnMain = container.workspace.saveWorkspaceState({
        userId: login.user.id,
        sessionId: login.session.id,
        expectedRevision: reboot.workspaceState.revision,
        state: {
          ...reboot.workspaceState,
          onboardingTour: {
            version: 1,
            status: "dismissed",
            updatedAt: mainDismissedAt,
          },
        },
        branchSnapshot: undefined,
        branchRuntimeState: switched.branchView.runtimeState,
      });
      expect(savedOnMain.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "dismissed",
        updatedAt: mainDismissedAt,
      });

      // Malformed onboardingTour payload is safely normalized on save & bootstrap
      const savedMalformed = container.workspace.saveWorkspaceState({
        userId: login.user.id,
        sessionId: login.session.id,
        expectedRevision: savedOnMain.workspaceState.revision,
        state: {
          ...savedOnMain.workspaceState,
          onboardingTour: {
            version: -1,
            status: "unknown" as never,
            updatedAt: 123 as never,
          },
        },
      });
      expect(savedMalformed.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "pending",
        updatedAt: null,
      });

      const afterMalformedBoot = container.workspace.getBootstrapPayload(login.user.id);
      expect(afterMalformedBoot.workspaceState.onboardingTour).toEqual({
        version: 1,
        status: "pending",
        updatedAt: null,
      });
    } finally {
      container.close();
    }
  });

  it("sanitizes workspace params/slots and strips legacy temperature keys on write", () => {
    const container = createAppContainer({
      dbPath,
      defaultSkillsDir: skillsDir,
      appSecretKey: "test-master-secret-key-123456",
      enableIdleSweepTimer: false,
    });

    try {
      const login = container.identity.login({
        username: "SanitizeTester",
        onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
      });
      const boot = container.workspace.getBootstrapPayload(login.user.id);

      const dirtyPayload = {
        ...boot.workspaceState,
        stage1Temp: 0.9,
        stage2Temp: 0.4,
        stage2MultiTargets: [{ providerId: "openai", modelId: "gpt-4.1" }],
        stage1Params: {
          temperature: 99,
          topP: 0.85,
          maxTokens: 1.5,
          reasoningEffort: "high",
        },
        stage2SingleParams: {},
        stage2ParallelSlots: [
          {
            slotId: "s1",
            providerId: "openai",
            modelId: "gpt-4.1",
            params: { temperature: 0.3, seed: -5 },
          },
          {
            slotId: "s1", // duplicate slotId dropped
            providerId: "openai",
            modelId: "gpt-4.1-mini",
            params: {},
          },
          {
            slotId: "s2",
            providerId: "deepseek",
            modelId: "deepseek-chat",
            params: {},
          },
          {
            slotId: "s3",
            providerId: "qwen",
            modelId: "qwen-max",
            params: { maxTokens: 2048 },
          },
          {
            slotId: "s4",
            providerId: "doubao",
            modelId: "doubao-pro",
            params: {},
          },
          {
            slotId: "s5", // exceeds cap of 4
            providerId: "gemini",
            modelId: "gemini-2.5-pro",
            params: {},
          },
        ],
      };

      const saved = container.workspace.saveWorkspaceState({
        userId: login.user.id,
        sessionId: login.session.id,
        expectedRevision: boot.workspaceState.revision,
        state: dirtyPayload as never,
      });

      const serialized = JSON.stringify(saved.workspaceState);
      expect(serialized).not.toContain("stage1Temp");
      expect(serialized).not.toContain("stage2Temp");
      expect(serialized).not.toContain("stage2MultiTargets");

      expect(saved.workspaceState.stage1Params).toEqual({
        topP: 0.85,
        reasoningEffort: "high",
      });
      // Explicit empty object {} is preserved rather than reverted to default T=0.2
      expect(saved.workspaceState.stage2SingleParams).toEqual({});
      expect(saved.workspaceState.stage2ParallelSlots).toHaveLength(4);
      expect(saved.workspaceState.stage2ParallelSlots.map((s) => s.slotId)).toEqual([
        "s1",
        "s2",
        "s3",
        "s4",
      ]);
      expect(saved.workspaceState.stage2ParallelSlots[0].params).toEqual({
        temperature: 0.3,
      });
    } finally {
      container.close();
    }
  });
});
