"use client";

import * as React from "react";
import { ComparisonPanel } from "@/components/studio/comparison-panel";
import { ProviderConfigSheet } from "@/components/studio/provider-config-sheet";
import { SkillLibrarySheet } from "@/components/studio/skill-library-sheet";
import { Stage1Panel } from "@/components/studio/stage1-panel";
import { Stage2Panel } from "@/components/studio/stage2-panel";
import { TopBar } from "@/components/studio/top-bar";
import {
  buildUserCredentialsPayload,
  getProviderModels,
  isProviderReady,
  loadProviderOverrides,
  saveProviderOverrides,
  type RemoteModelsMap,
  type Stage1RunView,
  type Stage2RunItemView,
} from "@/components/studio/types";
import { Skeleton } from "@/components/ui/skeleton";
import { DEFAULT_TEMPERATURE } from "@/lib/constants";
import { DEFAULT_STAGE1_INPUTS, DEFAULT_STAGE2_PROMPT } from "@/lib/presets";
import { renderStage2Prompt } from "@/lib/prompt-engine";
import type {
  ComparisonGroup,
  ModelTarget,
  ProviderId,
  ProviderPublicInfo,
  ProviderUserOverridesMap,
  RenderedPrompt,
  SkillMeta,
  Stage1Inputs,
  Stage2Inputs,
} from "@/types/studio";

export function StudioWorkspace() {
  const [initializing, setInitializing] = React.useState(true);
  const [providers, setProviders] = React.useState<ProviderPublicInfo[]>([]);
  const [overrides, setOverrides] = React.useState<ProviderUserOverridesMap>({});
  const [remoteModels, setRemoteModels] = React.useState<RemoteModelsMap>({});
  const [skills, setSkills] = React.useState<SkillMeta[]>([]);
  const [groups, setGroups] = React.useState<ComparisonGroup[]>([]);
  const [selectedGroupHash, setSelectedGroupHash] = React.useState<string | null>(
    null,
  );

  // Drawers
  const [skillsSheetOpen, setSkillsSheetOpen] = React.useState(false);
  const [skillFocusName, setSkillFocusName] = React.useState<string | null>(null);
  const [providersSheetOpen, setProvidersSheetOpen] = React.useState(false);

  // Stage 1 state
  const [stage1Inputs, setStage1Inputs] =
    React.useState<Stage1Inputs>(DEFAULT_STAGE1_INPUTS);
  const [stage1Target, setStage1Target] = React.useState<ModelTarget | null>(null);
  const [stage1Temp, setStage1Temp] = React.useState(DEFAULT_TEMPERATURE);
  const [stage1Running, setStage1Running] = React.useState(false);
  const [stage1Elapsed, setStage1Elapsed] = React.useState(0);
  const [stage1Result, setStage1Result] = React.useState<Stage1RunView | null>(
    null,
  );
  const [stage1Error, setStage1Error] = React.useState<{
    errorCode: string;
    message: string;
    detail?: string;
    rawContent?: string;
  } | null>(null);

  // Stage 2 state
  const [stage2Inputs, setStage2Inputs] = React.useState<Stage2Inputs>({
    stage1Result: {
      thinking_process: "",
      recommended_scene: "",
      recommended_domain: "",
    },
    systemPrompt: DEFAULT_STAGE2_PROMPT.systemPrompt,
    userPrompt: DEFAULT_STAGE2_PROMPT.userPrompt,
    skillName: null,
    skillContent: "",
    fenceData: DEFAULT_STAGE1_INPUTS.fenceData,
    dataSnapshot: DEFAULT_STAGE1_INPUTS.dataSnapshot,
    outputSchema: DEFAULT_STAGE2_PROMPT.outputSchema,
  });
  const [stage2Locked, setStage2Locked] = React.useState(false);
  const [syncFence, setSyncFence] = React.useState(true);
  const [syncSnapshot, setSyncSnapshot] = React.useState(true);
  const [skillMatchStatus, setSkillMatchStatus] = React.useState<
    "matched" | "missing" | "fallback" | "bare"
  >("missing");
  const [stage2ParallelMode, setStage2ParallelMode] = React.useState(false);
  const [stage2SingleTarget, setStage2SingleTarget] =
    React.useState<ModelTarget | null>(null);
  const [stage2MultiTargets, setStage2MultiTargets] = React.useState<ModelTarget[]>([]);
  const [stage2Temp, setStage2Temp] = React.useState(DEFAULT_TEMPERATURE);
  const [stage2Running, setStage2Running] = React.useState(false);
  const [stage2Elapsed, setStage2Elapsed] = React.useState(0);
  const [stage2Runs, setStage2Runs] = React.useState<Stage2RunItemView[]>([]);
  const [stage2LastPrompt, setStage2LastPrompt] =
    React.useState<RenderedPrompt | null>(null);
  const [savingComparison, setSavingComparison] = React.useState(false);
  const [justSavedGroup, setJustSavedGroup] = React.useState(false);

  const hasStage1Result = Boolean(
    stage1Result || stage2Inputs.stage1Result.recommended_domain.trim(),
  );

  const overridesRef = React.useRef(overrides);
  overridesRef.current = overrides;

  const fetchModelsForProvider = React.useCallback(
    async (
      providerId: ProviderId,
      overridesSnapshot?: ProviderUserOverridesMap,
    ) => {
      const effectiveOverrides = overridesSnapshot ?? overridesRef.current;
      setRemoteModels((prev) => ({
        ...prev,
        [providerId]: {
          models: prev[providerId]?.models ?? [],
          loading: true,
          error: null,
          fetchedAt: prev[providerId]?.fetchedAt ?? null,
        },
      }));

      try {
        const res = await fetch("/api/providers/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            providerId,
            userCredentials: buildUserCredentialsPayload(effectiveOverrides),
          }),
        });
        const data = await res.json();
        if (!data.ok || !Array.isArray(data.models)) {
          setRemoteModels((prev) => ({
            ...prev,
            [providerId]: {
              models: prev[providerId]?.models ?? [],
              loading: false,
              error: data.message ?? "获取模型失败",
              fetchedAt: prev[providerId]?.fetchedAt ?? null,
            },
          }));
          return;
        }
        setRemoteModels((prev) => ({
          ...prev,
          [providerId]: {
            models: data.models as string[],
            loading: false,
            error: null,
            fetchedAt: Date.now(),
          },
        }));
      } catch (err) {
        setRemoteModels((prev) => ({
          ...prev,
          [providerId]: {
            models: prev[providerId]?.models ?? [],
            loading: false,
            error: err instanceof Error ? err.message : "网络请求失败",
            fetchedAt: prev[providerId]?.fetchedAt ?? null,
          },
        }));
      }
    },
    [],
  );

  const fetchAllReadyModels = React.useCallback(
    (
      providerList: ProviderPublicInfo[],
      overridesSnapshot?: ProviderUserOverridesMap,
    ) => {
      const effectiveOverrides = overridesSnapshot ?? overridesRef.current;
      const readyList = providerList.filter((p) =>
        isProviderReady(p, effectiveOverrides),
      );
      for (const p of readyList) {
        void fetchModelsForProvider(p.id, effectiveOverrides);
      }
    },
    [fetchModelsForProvider],
  );

  // Initial load: providers, preset (also seeds default skills), skills, experiments, localStorage overrides
  React.useEffect(() => {
    const localOverrides = loadProviderOverrides();
    setOverrides(localOverrides);

    void (async () => {
      try {
        const [provRes, presetRes, expRes] = await Promise.all([
          fetch("/api/providers"),
          fetch("/api/presets/default"),
          fetch("/api/experiments"),
        ]);
        const [provData, presetData, expData] = await Promise.all([
          provRes.json(),
          presetRes.json(),
          expRes.json(),
        ]);

        if (provData.ok && Array.isArray(provData.providers)) {
          const loadedProviders = provData.providers as ProviderPublicInfo[];
          setProviders(loadedProviders);

          // Background fetch available models for ready providers
          fetchAllReadyModels(loadedProviders, localOverrides);
        }

        if (presetData.ok && presetData.preset) {
          setStage1Inputs(presetData.preset.stage1);
          setStage2Inputs((prev) => ({
            ...prev,
            systemPrompt: presetData.preset.stage2.systemPrompt,
            userPrompt: presetData.preset.stage2.userPrompt,
            outputSchema: presetData.preset.stage2.outputSchema,
            fenceData: presetData.preset.stage1.fenceData,
            dataSnapshot: presetData.preset.stage1.dataSnapshot,
          }));
          if (Array.isArray(presetData.skills)) {
            setSkills(presetData.skills);
          }
        }

        if (expData.ok && Array.isArray(expData.groups)) {
          setGroups(expData.groups);
          if (expData.groups[0]) {
            setSelectedGroupHash(expData.groups[0].inputHash);
          }
        }
      } finally {
        setInitializing(false);
      }
    })();
  }, []);

  // Auto-select and reconcile available models across providers (ready providers first, OpenRouter first)
  React.useEffect(() => {
    if (providers.length === 0) return;

    const orderedProviders = [
      ...providers.filter((p) => isProviderReady(p, overrides)),
      ...providers.filter((p) => !isProviderReady(p, overrides)),
    ];

    const availableTargets: ModelTarget[] = [];
    const modelsByProvider = new Map<ProviderId, Set<string>>();
    for (const p of orderedProviders) {
      const models = getProviderModels(p, overrides, remoteModels);
      modelsByProvider.set(p.id, new Set(models));
      for (const modelId of models) {
        availableTargets.push({ providerId: p.id, modelId });
      }
    }

    const isTargetAvailable = (target: ModelTarget | null): boolean => {
      if (!target) return false;
      if (remoteModels[target.providerId]?.loading) return true;
      return Boolean(modelsByProvider.get(target.providerId)?.has(target.modelId));
    };

    setStage1Target((prev) => {
      if (prev && isTargetAvailable(prev)) return prev;
      return availableTargets[0] ?? null;
    });

    setStage2SingleTarget((prev) => {
      if (prev && isTargetAvailable(prev)) return prev;
      return availableTargets[0] ?? null;
    });

    setStage2MultiTargets((prev) => {
      const retained = prev.filter((t) => isTargetAvailable(t));
      if (retained.length > 0) return retained;
      return availableTargets.slice(0, 2);
    });
  }, [providers, overrides, remoteModels]);

  // Elapsed timers during inference
  React.useEffect(() => {
    if (!stage1Running) return;
    const start = Date.now();
    const timer = setInterval(() => setStage1Elapsed(Date.now() - start), 100);
    return () => clearInterval(timer);
  }, [stage1Running]);

  React.useEffect(() => {
    if (!stage2Running) return;
    const start = Date.now();
    const timer = setInterval(() => setStage2Elapsed(Date.now() - start), 100);
    return () => clearInterval(timer);
  }, [stage2Running]);

  // Sync Stage 1 fenceData & dataSnapshot to Stage 2 when enabled and unlocked
  React.useEffect(() => {
    if (stage2Locked) return;
    setStage2Inputs((prev) => ({
      ...prev,
      ...(syncFence ? { fenceData: stage1Inputs.fenceData } : {}),
      ...(syncSnapshot ? { dataSnapshot: stage1Inputs.dataSnapshot } : {}),
    }));
  }, [
    stage1Inputs.fenceData,
    stage1Inputs.dataSnapshot,
    syncFence,
    syncSnapshot,
    stage2Locked,
  ]);

  const matchSkillForDomain = React.useCallback(async (domain: string) => {
    const trimmed = domain.trim();
    if (!trimmed) {
      setSkillMatchStatus("missing");
      setStage2Inputs((prev) => ({ ...prev, skillName: null, skillContent: "" }));
      return;
    }
    try {
      const res = await fetch(
        `/api/skills/match?domain=${encodeURIComponent(trimmed)}`,
      );
      const data = await res.json();
      if (data.ok && data.matched && data.skill) {
        setSkillMatchStatus("matched");
        setStage2Inputs((prev) => ({
          ...prev,
          skillName: data.skill.fileName,
          skillContent: data.skill.content,
        }));
      } else {
        setSkillMatchStatus("missing");
        setStage2Inputs((prev) => ({
          ...prev,
          skillName: null,
          skillContent: "",
        }));
      }
    } catch {
      setSkillMatchStatus("missing");
    }
  }, []);

  // Re-match Skill whenever domain changes in Stage 2 (unless locked or manually set to fallback/bare)
  const stage2Domain = stage2Inputs.stage1Result.recommended_domain;
  React.useEffect(() => {
    if (!stage2Domain.trim() || stage2Locked) return;
    void matchSkillForDomain(stage2Domain);
  }, [stage2Domain, stage2Locked, matchSkillForDomain]);

  const handleSaveOverrides = (next: ProviderUserOverridesMap) => {
    setOverrides(next);
    saveProviderOverrides(next);
  };

  const handleResetDefault = async () => {
    const res = await fetch("/api/presets/default");
    const data = await res.json();
    if (!data.ok || !data.preset) return;
    setStage1Inputs(data.preset.stage1);
    setStage1Result(null);
    setStage1Error(null);
    setStage2Locked(false);
    setSyncFence(true);
    setSyncSnapshot(true);
    setStage2Runs([]);
    setJustSavedGroup(false);
    setSkillMatchStatus("missing");
    setStage2Inputs({
      stage1Result: {
        thinking_process: "",
        recommended_scene: "",
        recommended_domain: "",
      },
      systemPrompt: data.preset.stage2.systemPrompt,
      userPrompt: data.preset.stage2.userPrompt,
      outputSchema: data.preset.stage2.outputSchema,
      skillName: null,
      skillContent: "",
      fenceData: data.preset.stage1.fenceData,
      dataSnapshot: data.preset.stage1.dataSnapshot,
    });
    if (Array.isArray(data.skills)) {
      setSkills(data.skills);
    }
  };

  const handleRunStage1 = async () => {
    if (!stage1Target) return;
    setStage1Running(true);
    setStage1Elapsed(0);
    setStage1Error(null);

    try {
      const res = await fetch("/api/run/stage1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputs: stage1Inputs,
          target: stage1Target,
          temperature: stage1Temp,
          userCredentials: buildUserCredentialsPayload(overrides),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setStage1Error({
          errorCode: data.errorCode ?? "ERROR",
          message: data.message ?? "Stage 1 执行失败",
          detail: data.detail,
          rawContent: data.rawContent,
        });
        return;
      }

      const runView: Stage1RunView = {
        providerId: data.providerId,
        modelId: data.modelId,
        result: data.result,
        renderedPrompt: data.renderedPrompt,
        rawResponse: data.rawResponse,
        latencyMs: data.latencyMs,
        usage: data.usage,
      };
      setStage1Result(runView);

      if (!stage2Locked) {
        setStage2Runs([]);
        setJustSavedGroup(false);
        setStage2Inputs((prev) => ({
          ...prev,
          stage1Result: data.result,
          ...(syncFence ? { fenceData: stage1Inputs.fenceData } : {}),
          ...(syncSnapshot ? { dataSnapshot: stage1Inputs.dataSnapshot } : {}),
        }));
      }
    } catch (err) {
      setStage1Error({
        errorCode: "NETWORK_ERROR",
        message: err instanceof Error ? err.message : "请求失败",
      });
    } finally {
      setStage1Running(false);
    }
  };

  const executeStage2Targets = async (
    targets: ModelTarget[],
    mergeWithExisting: boolean,
  ) => {
    setStage2Running(true);
    setStage2Elapsed(0);
    setJustSavedGroup(false);

    try {
      const res = await fetch("/api/run/stage2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputs: stage2Inputs,
          targets,
          temperature: stage2Temp,
          userCredentials: buildUserCredentialsPayload(overrides),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setStage2Runs([
          {
            ok: false,
            providerId: targets[0].providerId,
            modelId: targets[0].modelId,
            errorCode: data.errorCode ?? "ERROR",
            message: data.message ?? "Stage 2 执行失败",
            detail: data.detail,
            latencyMs: 0,
          },
        ]);
        return;
      }

      setStage2LastPrompt(data.renderedPrompt);
      const nextRuns = data.runs as Stage2RunItemView[];

      if (mergeWithExisting) {
        setStage2Runs((prev) => {
          const replacedKeys = new Set(
            nextRuns.map((r) => `${r.providerId}:${r.modelId}`),
          );
          const kept = prev.filter(
            (r) => !replacedKeys.has(`${r.providerId}:${r.modelId}`),
          );
          return [...kept, ...nextRuns];
        });
      } else {
        setStage2Runs(nextRuns);
      }
    } finally {
      setStage2Running(false);
    }
  };

  const handleRunStage2 = async () => {
    const targets = stage2ParallelMode
      ? stage2MultiTargets
      : stage2SingleTarget
        ? [stage2SingleTarget]
        : [];
    if (targets.length === 0) return;
    await executeStage2Targets(targets, false);
  };

  const handleRetrySingleStage2 = async (target: ModelTarget) => {
    await executeStage2Targets([target], true);
  };

  const handleSaveComparison = async () => {
    const okRuns = stage2Runs.filter((r) => r.ok);
    if (okRuns.length === 0) return;
    setSavingComparison(true);

    const rendered = stage2LastPrompt ?? renderStage2Prompt(stage2Inputs);
    const stage1ModelLabel = stage1Result
      ? `${stage1Result.providerId}:${stage1Result.modelId}`
      : "manual";

    try {
      const res = await fetch("/api/experiments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage1Inputs,
          stage1Output: stage2Inputs.stage1Result,
          stage2Inputs,
          runs: okRuns.map((r) => ({
            providerId: r.providerId,
            modelId: r.modelId,
            temperature: stage2Temp,
            stage1Model: stage1ModelLabel,
            stage2Output: r.result,
            renderedPrompt: rendered,
            rawResponse: r.rawResponse,
            latencyMs: r.latencyMs,
            usage: r.usage,
          })),
        }),
      });
      const data = await res.json();
      if (data.ok && Array.isArray(data.groups)) {
        setGroups(data.groups);
        if (data.group?.inputHash) {
          setSelectedGroupHash(data.group.inputHash);
        }
        setJustSavedGroup(true);
      }
    } finally {
      setSavingComparison(false);
    }
  };

  const handleQuickUploadSkill = async (file: File) => {
    const formData = new FormData();
    formData.set("overwrite", "true");
    formData.append("files", file);
    const res = await fetch("/api/skills", { method: "POST", body: formData });
    const data = await res.json();
    if (data.ok && Array.isArray(data.skills)) {
      setSkills(data.skills);
      if (stage2Inputs.stage1Result.recommended_domain) {
        await matchSkillForDomain(stage2Inputs.stage1Result.recommended_domain);
      }
    }
  };

  const handleSelectFallbackSkill = async (fileName: string) => {
    const res = await fetch(`/api/skills/${encodeURIComponent(fileName)}`);
    const data = await res.json();
    if (data.ok && data.skill) {
      setSkillMatchStatus("fallback");
      setStage2Inputs((prev) => ({
        ...prev,
        skillName: data.skill.fileName,
        skillContent: data.skill.content,
      }));
    }
  };

  const handleAllowBareRun = () => {
    setSkillMatchStatus("bare");
    setStage2Inputs((prev) => ({
      ...prev,
      skillName: null,
      skillContent: "",
    }));
  };

  const handleSkillsChanged = (nextSkills: SkillMeta[]) => {
    setSkills(nextSkills);
    if (!stage2Locked && stage2Inputs.stage1Result.recommended_domain) {
      void matchSkillForDomain(stage2Inputs.stage1Result.recommended_domain);
    }
  };

  const handleRenameGroup = async (hash: string, title: string) => {
    const res = await fetch(
      `/api/experiments/groups/${encodeURIComponent(hash)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      },
    );
    const data = await res.json();
    if (data.ok && Array.isArray(data.groups)) {
      setGroups(data.groups);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    const res = await fetch(`/api/experiments/${encodeURIComponent(runId)}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (data.ok && Array.isArray(data.groups)) {
      setGroups(data.groups);
    }
  };

  const readyProviderCount = React.useMemo(
    () => providers.filter((p) => isProviderReady(p, overrides)).length,
    [providers, overrides],
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopBar
        skillCount={skills.length}
        readyProviderCount={readyProviderCount}
        totalProviderCount={providers.length || 6}
        onResetDefault={() => void handleResetDefault()}
        onOpenSkills={() => {
          setSkillFocusName(null);
          setSkillsSheetOpen(true);
        }}
        onOpenProviders={() => setProvidersSheetOpen(true)}
      />

      <main className="mx-auto max-w-[1480px] space-y-6 px-4 py-6 sm:px-6">
        {initializing ? (
          <div className="space-y-6">
            <Skeleton className="h-[460px] w-full rounded-2xl" />
            <Skeleton className="h-[220px] w-full rounded-2xl" />
            <Skeleton className="h-[180px] w-full rounded-2xl" />
          </div>
        ) : (
          <>
            <Stage1Panel
              inputs={stage1Inputs}
              onChangeInputs={setStage1Inputs}
              providers={providers}
              overrides={overrides}
              remoteModels={remoteModels}
              target={stage1Target}
              onChangeTarget={setStage1Target}
              temperature={stage1Temp}
              onChangeTemperature={setStage1Temp}
              running={stage1Running}
              elapsedMs={stage1Elapsed}
              runResult={stage1Result}
              errorState={stage1Error}
              onRun={() => void handleRunStage1()}
              onOpenProviders={() => setProvidersSheetOpen(true)}
            />

            <Stage2Panel
              hasStage1Result={hasStage1Result}
              inputs={stage2Inputs}
              onChangeInputs={(next) => {
                setJustSavedGroup(false);
                setStage2Inputs(next);
              }}
              locked={stage2Locked}
              onToggleLock={setStage2Locked}
              syncFence={syncFence}
              onToggleSyncFence={setSyncFence}
              syncSnapshot={syncSnapshot}
              onToggleSyncSnapshot={setSyncSnapshot}
              skillMatchStatus={skillMatchStatus}
              skills={skills}
              onQuickUploadSkill={(f) => void handleQuickUploadSkill(f)}
              onSelectFallbackSkill={(name) => void handleSelectFallbackSkill(name)}
              onAllowBareRun={handleAllowBareRun}
              onOpenSkillDoc={(name) => {
                setSkillFocusName(name ?? null);
                setSkillsSheetOpen(true);
              }}
              providers={providers}
              overrides={overrides}
              remoteModels={remoteModels}
              parallelMode={stage2ParallelMode}
              onChangeParallelMode={setStage2ParallelMode}
              singleTarget={stage2SingleTarget}
              onChangeSingleTarget={setStage2SingleTarget}
              multiTargets={stage2MultiTargets}
              onChangeMultiTargets={setStage2MultiTargets}
              temperature={stage2Temp}
              onChangeTemperature={setStage2Temp}
              running={stage2Running}
              elapsedMs={stage2Elapsed}
              runs={stage2Runs}
              lastRenderedPrompt={stage2LastPrompt}
              savingComparison={savingComparison}
              justSavedGroup={justSavedGroup}
              onRun={() => void handleRunStage2()}
              onRetrySingle={(target) => void handleRetrySingleStage2(target)}
              onSaveComparison={() => void handleSaveComparison()}
              onOpenProviders={() => setProvidersSheetOpen(true)}
            />

            <ComparisonPanel
              groups={groups}
              selectedGroupHash={selectedGroupHash}
              onSelectGroup={setSelectedGroupHash}
              onRenameGroup={handleRenameGroup}
              onDeleteRun={handleDeleteRun}
            />
          </>
        )}
      </main>

      <SkillLibrarySheet
        open={skillsSheetOpen}
        onOpenChange={setSkillsSheetOpen}
        skills={skills}
        onSkillsChanged={handleSkillsChanged}
        initialSelectName={skillFocusName}
      />

      <ProviderConfigSheet
        open={providersSheetOpen}
        onOpenChange={setProvidersSheetOpen}
        providers={providers}
        overrides={overrides}
        remoteModels={remoteModels}
        onSaveOverrides={handleSaveOverrides}
        onFetchModels={(pid, snap) => void fetchModelsForProvider(pid, snap)}
        onFetchAllReadyModels={() => fetchAllReadyModels(providers)}
      />
    </div>
  );
}
