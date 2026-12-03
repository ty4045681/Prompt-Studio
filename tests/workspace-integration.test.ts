import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { computeStage2InputHash } from "@/lib/prompt-engine";
import { createAppContainer } from "@/shared/app-container";
import { AppError } from "@/shared/errors";
import type { Stage1Output, Stage2Inputs, Stage2Output } from "@/types/studio";

describe("multi-user workspace end-to-end integration", () => {
  let tmpDir: string;
  let skillsDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-collab-"));
    skillsDir = path.join(tmpDir, "skills");
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, "充电规划域.md"), "# 初始充电规划\n规则 A", "utf8");
    fs.writeFileSync(path.join(skillsDir, "座舱舒适域.md"), "# 初始座舱舒适\n规则 B", "utf8");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("completes full multi-user lifecycle: login, eviction & cross-device roaming, branch edits, governance upgrade, main merge, live/offline notifications, and 3-way conflict resolution", async () => {
    const container = createAppContainer({
      dbPath: path.join(tmpDir, "studio.db"),
      defaultSkillsDir: skillsDir,
      appSecretKey: "e2e-integration-master-key-987654",
      enableIdleSweepTimer: false,
    });

    try {
      // 1. Alice logs in on PC -> becomes initial main_maintainer, starts on work/alice
      const alicePc = container.identity.login({
        username: "Alice",
        userAgent: "Windows Chrome",
        onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
      });
      expect(alicePc.user.role).toBe("main_maintainer");

      container.workspace.saveUserProviderConfig(alicePc.user.id, {
        openai: { apiKey: "sk-alice-e2e-key-5678", customModels: ["gpt-4.1"] },
      });

      const pcBoot = container.workspace.getBootstrapPayload(alicePc.user.id);
      const savedPc = container.workspace.saveWorkspaceState({
        userId: alicePc.user.id,
        sessionId: alicePc.session.id,
        expectedRevision: pcBoot.workspaceState.revision,
        state: {
          ...pcBoot.workspaceState,
          stage1Target: { providerId: "openai", modelId: "gpt-4.1" },
          stage1Params: { temperature: 0.5 },
          uiPreferences: { theme: "dark", fontSize: "lg" },
        },
        branchSnapshot: {
          ...pcBoot.branchView.snapshot,
          stage1SystemPrompt: "Alice PC 调优 Prompt",
        },
        branchRuntimeState: {
          ...pcBoot.branchView.runtimeState,
          stage2Locked: true,
        },
      });
      expect(savedPc.workspaceState.revision).toBe(2);

      // Alice logs in on Phone -> PC evicted, Phone restores exact state & encrypted key
      const alicePhone = container.identity.login({
        username: "alice",
        userAgent: "iPhone Safari",
        onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
      });
      expect(() =>
        container.identity.authenticateToken(alicePc.rawToken, { touchActivity: true }),
      ).toThrowError(AppError);

      const phoneBoot = container.workspace.getBootstrapPayload(alicePhone.user.id);
      expect(phoneBoot.workspaceState.stage1Target).toEqual({
        providerId: "openai",
        modelId: "gpt-4.1",
      });
      expect(phoneBoot.workspaceState.stage1Params).toEqual({ temperature: 0.5 });
      expect("stage1Temp" in phoneBoot.workspaceState).toBe(false);
      expect(phoneBoot.workspaceState.uiPreferences).toEqual({
        theme: "dark",
        fontSize: "lg",
      });
      expect(phoneBoot.branchView.snapshot.stage1SystemPrompt).toBe("Alice PC 调优 Prompt");
      expect(phoneBoot.branchView.runtimeState.stage2Locked).toBe(true);
      expect(
        phoneBoot.providers.find((p) => p.id === "openai")?.keyMask,
      ).toBe("sk-****5678");

      // 2. Bob logs in -> branch_editor, edits skill, saves comparison, commits & creates MR
      const bob = container.identity.login({
        username: "Bob",
        userAgent: "Mac Chrome",
        onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
      });
      expect(bob.user.role).toBe("branch_editor");

      container.vcs.saveSkillForBranch(
        bob.user.id,
        "work/bob",
        "充电规划域.md",
        "# 初始充电规划\n规则 A\nBob 新增慢充兜底",
      );
      const bobCommit = await container.vcs.commitBranchDraft({
        userId: bob.user.id,
        username: "Bob",
        branchName: "work/bob",
        message: "补充慢充兜底规则",
      });

      const s1Out: Stage1Output = {
        thinking_process: "t1",
        recommended_scene: "低电量补能",
        recommended_domain: "充电规划域",
      };
      const s2Inputs: Stage2Inputs = {
        stage1Result: s1Out,
        systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
        userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
        skillName: "充电规划域.md",
        skillContent: "# 初始充电规划\n规则 A\nBob 新增慢充兜底",
        fenceData: DEFAULT_STAGE1_INPUTS.fenceData,
        dataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
        outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
      };
      const s2Out: Stage2Output = {
        thinking_process: "t2",
        selected_tool: "charge()",
        card_title: "补能提醒",
        card_body: "去充电",
        card_buttons: ["去"],
        broadcast_text: "请充电",
        urgency_level: "高",
        reminder_level: "强弹窗",
      };
      const expGroup = await container.experiments.saveRuns(
        {
          tenantId: "default",
          workspaceId: "default",
          actorId: bob.user.id,
          userId: bob.user.id,
          username: "Bob",
          sessionId: bob.session.id,
          role: bob.user.role,
          roles: [bob.user.role],
        },
        {
          inputHash: computeStage2InputHash(s2Inputs),
          branchName: "work/bob",
          baseCommitId: bobCommit.id,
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
              latencyMs: 120,
              usage: null,
            },
          ],
        },
      );

      const mr = await container.vcs.createMergeRequest({
        userId: bob.user.id,
        username: "Bob",
        sourceBranch: "work/bob",
        title: "完善充电慢充兜底",
        evidenceGroupIds: [expGroup.id],
      });

      // Charlie logs in BEFORE merge (online), then Alice approves Bob and merges MR
      const charlie = container.identity.login({
        username: "Charlie",
        onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
      });

      const upgReq = container.governance.submitUpgradeRequest({
        userId: bob.user.id,
        reason: "负责充电域迭代",
      });
      container.governance.reviewUpgradeRequest({
        reviewerUserId: alicePhone.user.id,
        requestId: upgReq.id,
        decision: "approved",
      });
      expect(container.identity.getUserById(bob.user.id)?.role).toBe("main_maintainer");

      const merged = await container.vcs.mergeIntoMain({
        actorUserId: alicePhone.user.id,
        actorUsername: "Alice",
        mergeRequestId: mr.id,
      });

      // 4. Online Charlie acks live banner -> popup cleared while unread remains 1
      expect(container.notifications.getPendingPopupUpdates(charlie.user.id)).toHaveLength(1);
      container.notifications.ackLive(charlie.user.id, merged.notificationSeq);
      expect(container.notifications.getPendingPopupUpdates(charlie.user.id)).toHaveLength(0);
      expect(container.notifications.listNotifications(charlie.user.id).unreadCount).toBe(1);

      // Bob logs out and logs back in -> missed main merge by Alice triggers offline popup!
      container.identity.logout(bob.rawToken);
      const bobRelogin = container.identity.login({
        username: "Bob",
        onUserProvisionInTx: (ctx) => container.provisionUserInTx(ctx),
      });
      const bobPending = container.notifications.getPendingPopupUpdates(bobRelogin.user.id);
      expect(bobPending).toHaveLength(1);
      expect(bobPending[0].title).toBe("完善充电慢充兜底");
      container.notifications.ackPopup(bobRelogin.user.id, bobPending[0].seq);
      expect(container.notifications.getPendingPopupUpdates(bobRelogin.user.id)).toHaveLength(0);

      // 5. Charlie edits same 充电规划域.md on work/charlie -> conflict on sync-main -> resolve -> merge!
      container.vcs.saveSkillForBranch(
        charlie.user.id,
        "work/charlie",
        "充电规划域.md",
        "# 初始充电规划\n规则 A\nCharlie 冲突改写",
      );
      await container.vcs.commitBranchDraft({
        userId: charlie.user.id,
        username: "Charlie",
        branchName: "work/charlie",
        message: "Charlie 修改充电规划",
      });

      const conflictOutcome = await container.vcs.syncMainIntoBranch({
        userId: charlie.user.id,
        username: "Charlie",
        branchName: "work/charlie",
      });
      expect(conflictOutcome.status).toBe("conflict");
      expect(conflictOutcome.conflicts?.[0]?.key).toBe("充电规划域.md");

      const resolvedSync = await container.vcs.syncMainIntoBranch({
        userId: charlie.user.id,
        username: "Charlie",
        branchName: "work/charlie",
        resolutions: {
          "skill:充电规划域.md": {
            choice: "custom",
            customValue: "# 初始充电规划\n规则 A\nBob + Charlie 融合版本",
          },
        },
      });
      expect(resolvedSync.status).toBe("merged");

      const finalMerge = await container.vcs.mergeIntoMain({
        actorUserId: bobRelogin.user.id,
        actorUsername: "Bob",
        sourceBranch: "work/charlie",
        title: "合入 Charlie 融合充电规则",
      });
      const mainView = container.vcs.getEffectiveBranchView(bobRelogin.user.id, "main");
      expect(mainView.headCommit.id).toBe(finalMerge.commit.id);
      expect(mainView.snapshot.skills["充电规划域.md"]).toContain("Bob + Charlie 融合版本");
    } finally {
      container.close();
    }
  });
});
