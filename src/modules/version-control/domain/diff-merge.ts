import { sha256Hex } from "@/lib/prompt-engine";
import {
  SNAPSHOT_FIELD_DEFS,
  type BranchRuntimeState,
  type ChangeSummary,
  type ConflictResolutionChoice,
  type FieldDiffItem,
  type LineDiffEntry,
  type MergeConflictItem,
  type SkillDiffItem,
  type SnapshotDiff,
  type SnapshotFieldKey,
  type ThreeWayMergeResult,
  type WorkspaceAssetSnapshot,
} from "@/modules/version-control/domain/models";
import { AppError } from "@/shared/errors";

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

export function canonicalizeAssetSnapshot(
  snapshot: WorkspaceAssetSnapshot,
): WorkspaceAssetSnapshot {
  const sortedSkills: Record<string, string> = {};
  for (const key of Object.keys(snapshot.skills).sort((a, b) => a.localeCompare(b))) {
    sortedSkills[key] = normalizeNewlines(snapshot.skills[key]);
  }
  return {
    stage1SystemPrompt: normalizeNewlines(snapshot.stage1SystemPrompt),
    stage1UserPrompt: normalizeNewlines(snapshot.stage1UserPrompt),
    stage1FenceData: normalizeNewlines(snapshot.stage1FenceData),
    stage1DataSnapshot: normalizeNewlines(snapshot.stage1DataSnapshot),
    stage1KnowledgeBase: normalizeNewlines(snapshot.stage1KnowledgeBase),
    stage1CandidateDomains: normalizeNewlines(snapshot.stage1CandidateDomains),
    stage1OutputSchema: normalizeNewlines(snapshot.stage1OutputSchema),
    stage2SystemPrompt: normalizeNewlines(snapshot.stage2SystemPrompt),
    stage2UserPrompt: normalizeNewlines(snapshot.stage2UserPrompt),
    stage2OutputSchema: normalizeNewlines(snapshot.stage2OutputSchema),
    skills: sortedSkills,
  };
}

export function computeAssetBlobHash(snapshot: WorkspaceAssetSnapshot): string {
  return sha256Hex(JSON.stringify(canonicalizeAssetSnapshot(snapshot)));
}

export function snapshotsEqual(a: WorkspaceAssetSnapshot, b: WorkspaceAssetSnapshot): boolean {
  return computeAssetBlobHash(a) === computeAssetBlobHash(b);
}

export function createDefaultBranchRuntimeState(
  snapshot: WorkspaceAssetSnapshot,
): BranchRuntimeState {
  return {
    stage1Result: null,
    stage1Error: null,
    stage2Stage1Result: {
      thinking_process: "",
      recommended_scene: "",
      recommended_domain: "",
    },
    stage2FenceData: snapshot.stage1FenceData,
    stage2DataSnapshot: snapshot.stage1DataSnapshot,
    stage2SkillName: null,
    stage2SkillContent: "",
    stage2Locked: false,
    stage2LockedInputs: null,
    syncFence: true,
    syncSnapshot: true,
    skillMatchStatus: "missing",
    stage2Runs: [],
    stage2LastPrompt: null,
    justSavedGroup: false,
  };
}

const MAX_LCS_LINES = 600;

export function computeLineDiff(oldText: string, newText: string): LineDiffEntry[] {
  const normOld = normalizeNewlines(oldText);
  const normNew = normalizeNewlines(newText);
  if (normOld === normNew) {
    if (!normOld) return [];
    return normOld.split("\n").map((line, i) => ({
      type: "context",
      line,
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
    }));
  }

  const a = normOld === "" ? [] : normOld.split("\n");
  const b = normNew === "" ? [] : normNew.split("\n");

  if (a.length * b.length > MAX_LCS_LINES * MAX_LCS_LINES) {
    // Fallback linear diff when both texts are huge to prevent quadratic CPU spikes
    const out: LineDiffEntry[] = [];
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
      out.push({
        type: "context",
        line: a[prefix],
        oldLineNumber: prefix + 1,
        newLineNumber: prefix + 1,
      });
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix++;
    }
    for (let i = prefix; i < a.length - suffix; i++) {
      out.push({ type: "removed", line: a[i], oldLineNumber: i + 1, newLineNumber: null });
    }
    for (let j = prefix; j < b.length - suffix; j++) {
      out.push({ type: "added", line: b[j], oldLineNumber: null, newLineNumber: j + 1 });
    }
    for (let k = suffix; k > 0; k--) {
      const ai = a.length - k;
      const bi = b.length - k;
      out.push({
        type: "context",
        line: a[ai],
        oldLineNumber: ai + 1,
        newLineNumber: bi + 1,
      });
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const entries: LineDiffEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      entries.push({
        type: "context",
        line: a[i],
        oldLineNumber: i + 1,
        newLineNumber: j + 1,
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      entries.push({ type: "removed", line: a[i], oldLineNumber: i + 1, newLineNumber: null });
      i++;
    } else {
      entries.push({ type: "added", line: b[j], oldLineNumber: null, newLineNumber: j + 1 });
      j++;
    }
  }
  while (i < m) {
    entries.push({ type: "removed", line: a[i], oldLineNumber: i + 1, newLineNumber: null });
    i++;
  }
  while (j < n) {
    entries.push({ type: "added", line: b[j], oldLineNumber: null, newLineNumber: j + 1 });
    j++;
  }
  return entries;
}

export function diffAssetSnapshots(
  baseRaw: WorkspaceAssetSnapshot,
  targetRaw: WorkspaceAssetSnapshot,
): SnapshotDiff {
  const base = canonicalizeAssetSnapshot(baseRaw);
  const target = canonicalizeAssetSnapshot(targetRaw);

  const fields: FieldDiffItem[] = [];
  const changedFields: SnapshotFieldKey[] = [];

  for (const def of SNAPSHOT_FIELD_DEFS) {
    const oldValue = base[def.key];
    const newValue = target[def.key];
    const modified = oldValue !== newValue;
    if (modified) changedFields.push(def.key);
    fields.push({
      key: def.key,
      label: def.label,
      status: modified ? "modified" : "unchanged",
      oldValue,
      newValue,
      lines: modified ? computeLineDiff(oldValue, newValue) : [],
    });
  }

  const allSkillNames = Array.from(
    new Set([...Object.keys(base.skills), ...Object.keys(target.skills)]),
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));

  const skills: SkillDiffItem[] = [];
  const addedSkills: string[] = [];
  const modifiedSkills: string[] = [];
  const deletedSkills: string[] = [];

  for (const fileName of allSkillNames) {
    const oldVal = fileName in base.skills ? base.skills[fileName] : null;
    const newVal = fileName in target.skills ? target.skills[fileName] : null;
    if (oldVal === null && newVal !== null) {
      addedSkills.push(fileName);
      skills.push({
        fileName,
        status: "added",
        oldValue: null,
        newValue: newVal,
        lines: computeLineDiff("", newVal),
      });
    } else if (oldVal !== null && newVal === null) {
      deletedSkills.push(fileName);
      skills.push({
        fileName,
        status: "deleted",
        oldValue: oldVal,
        newValue: null,
        lines: computeLineDiff(oldVal, ""),
      });
    } else if (oldVal !== null && newVal !== null && oldVal !== newVal) {
      modifiedSkills.push(fileName);
      skills.push({
        fileName,
        status: "modified",
        oldValue: oldVal,
        newValue: newVal,
        lines: computeLineDiff(oldVal, newVal),
      });
    } else {
      skills.push({
        fileName,
        status: "unchanged",
        oldValue: oldVal,
        newValue: newVal,
        lines: [],
      });
    }
  }

  const parts: string[] = [];
  if (changedFields.length > 0) {
    const labels = changedFields
      .map((k) => SNAPSHOT_FIELD_DEFS.find((d) => d.key === k)?.label ?? k)
      .slice(0, 3);
    const suffix = changedFields.length > 3 ? ` 等 ${changedFields.length} 项配置` : "";
    parts.push(`更新 ${labels.join("、")}${suffix}`);
  }
  if (addedSkills.length > 0) parts.push(`新增 ${addedSkills.length} 份 Skill`);
  if (modifiedSkills.length > 0) parts.push(`更新 ${modifiedSkills.length} 份 Skill`);
  if (deletedSkills.length > 0) parts.push(`删除 ${deletedSkills.length} 份 Skill`);

  const hasChanges =
    changedFields.length > 0 ||
    addedSkills.length > 0 ||
    modifiedSkills.length > 0 ||
    deletedSkills.length > 0;

  return {
    hasChanges,
    fields,
    skills,
    summary: {
      changedFields,
      addedSkills,
      modifiedSkills,
      deletedSkills,
      text: parts.length > 0 ? parts.join("，") : "无资产内容改动",
    },
  };
}

export function findLowestCommonAncestor(params: {
  commitA: string;
  commitB: string;
  getParents: (commitId: string) => string[];
}): string {
  const { commitA, commitB, getParents } = params;
  if (commitA === commitB) return commitA;

  const ancestorsA = new Set<string>();
  const queueA: string[] = [commitA];
  while (queueA.length > 0) {
    const curr = queueA.shift()!;
    if (ancestorsA.has(curr)) continue;
    ancestorsA.add(curr);
    for (const p of getParents(curr)) {
      if (!ancestorsA.has(p)) queueA.push(p);
    }
  }

  // BFS from commitB to collect all common ancestors along with shortest BFS distance
  const depthB = new Map<string, number>();
  const bfsQueue: Array<{ id: string; depth: number }> = [{ id: commitB, depth: 0 }];
  while (bfsQueue.length > 0) {
    const { id, depth } = bfsQueue.shift()!;
    if (depthB.has(id)) continue;
    depthB.set(id, depth);
    for (const p of getParents(id)) {
      if (!depthB.has(p)) {
        bfsQueue.push({ id: p, depth: depth + 1 });
      }
    }
  }

  const common = Array.from(depthB.keys()).filter((id) => ancestorsA.has(id));
  if (common.length === 0) return commitA;
  if (common.length === 1) return common[0];

  // Eliminate any common ancestor that is a proper ancestor of another common ancestor
  const commonSet = new Set(common);
  const dominated = new Set<string>();
  for (const candidate of common) {
    const visited = new Set<string>([candidate]);
    const stack = [...getParents(candidate)];
    while (stack.length > 0) {
      const parent = stack.pop()!;
      if (visited.has(parent)) continue;
      visited.add(parent);
      if (commonSet.has(parent)) {
        dominated.add(parent);
      }
      for (const gp of getParents(parent)) {
        if (!visited.has(gp)) stack.push(gp);
      }
    }
  }

  const lowest = common.filter((id) => !dominated.has(id));
  if (lowest.length === 0) return common[0];
  lowest.sort((a, b) => (depthB.get(a) ?? 0) - (depthB.get(b) ?? 0));
  return lowest[0];
}

export function threeWayMergeSnapshots(
  baseRaw: WorkspaceAssetSnapshot,
  oursRaw: WorkspaceAssetSnapshot,
  theirsRaw: WorkspaceAssetSnapshot,
): ThreeWayMergeResult {
  const base = canonicalizeAssetSnapshot(baseRaw);
  const ours = canonicalizeAssetSnapshot(oursRaw);
  const theirs = canonicalizeAssetSnapshot(theirsRaw);

  const merged: WorkspaceAssetSnapshot = {
    ...ours,
    skills: {},
  };
  const conflicts: MergeConflictItem[] = [];

  for (const def of SNAPSHOT_FIELD_DEFS) {
    const bVal = base[def.key];
    const oVal = ours[def.key];
    const tVal = theirs[def.key];

    if (oVal === tVal) {
      merged[def.key] = oVal;
    } else if (oVal === bVal) {
      merged[def.key] = tVal;
    } else if (tVal === bVal) {
      merged[def.key] = oVal;
    } else {
      merged[def.key] = oVal;
      conflicts.push({
        id: `field:${def.key}`,
        kind: "field",
        key: def.key,
        label: def.label,
        conflictType: "modify-modify",
        baseValue: bVal,
        oursValue: oVal,
        theirsValue: tVal,
      });
    }
  }

  const allSkills = Array.from(
    new Set([
      ...Object.keys(base.skills),
      ...Object.keys(ours.skills),
      ...Object.keys(theirs.skills),
    ]),
  ).sort((a, b) => a.localeCompare(b));

  for (const fileName of allSkills) {
    const bVal = fileName in base.skills ? base.skills[fileName] : null;
    const oVal = fileName in ours.skills ? ours.skills[fileName] : null;
    const tVal = fileName in theirs.skills ? theirs.skills[fileName] : null;

    if (oVal === tVal) {
      if (oVal !== null) merged.skills[fileName] = oVal;
      continue;
    }
    if (oVal === bVal) {
      if (tVal !== null) merged.skills[fileName] = tVal;
      continue;
    }
    if (tVal === bVal) {
      if (oVal !== null) merged.skills[fileName] = oVal;
      continue;
    }

    // Both changed divergently
    if (oVal !== null) merged.skills[fileName] = oVal;
    let conflictType: MergeConflictItem["conflictType"] = "modify-modify";
    if (bVal === null) {
      conflictType = "add-add";
    } else if (oVal === null && tVal !== null) {
      conflictType = "delete-modify";
    } else if (oVal !== null && tVal === null) {
      conflictType = "modify-delete";
    }

    conflicts.push({
      id: `skill:${fileName}`,
      kind: "skill",
      key: fileName,
      label: `Skill: ${fileName}`,
      conflictType,
      baseValue: bVal,
      oursValue: oVal,
      theirsValue: tVal,
    });
  }

  return {
    mergedSnapshot: canonicalizeAssetSnapshot(merged),
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}

export function applyConflictResolutions(
  mergeResult: ThreeWayMergeResult,
  resolutions: Record<string, ConflictResolutionChoice>,
): WorkspaceAssetSnapshot {
  const next: WorkspaceAssetSnapshot = {
    ...mergeResult.mergedSnapshot,
    skills: { ...mergeResult.mergedSnapshot.skills },
  };

  for (const conflict of mergeResult.conflicts) {
    const res = resolutions[conflict.id];
    if (!res) {
      throw new AppError(
        "MERGE_CONFLICT",
        `仍有未解决的冲突项：${conflict.label}`,
        409,
        { data: { conflictId: conflict.id } },
      );
    }

    let resolvedVal: string | null = null;
    if (res.choice === "ours") {
      resolvedVal = conflict.oursValue;
    } else if (res.choice === "theirs") {
      resolvedVal = conflict.theirsValue;
    } else {
      resolvedVal = res.customValue ?? null;
    }

    if (conflict.kind === "field") {
      if (typeof resolvedVal !== "string") {
        throw new AppError("VALIDATION_ERROR", `字段 ${conflict.label} 必须保留文本内容`, 400);
      }
      next[conflict.key as SnapshotFieldKey] = resolvedVal;
    } else {
      if (resolvedVal === null) {
        delete next.skills[conflict.key];
      } else {
        next.skills[conflict.key] = resolvedVal;
      }
    }
  }

  return canonicalizeAssetSnapshot(next);
}
