import { AppError } from "@/shared/errors";
import type {
  ModelCallParams,
  RenderedPrompt,
  Stage1Output,
  Stage2Inputs,
  Stage2Output,
  TokenUsage,
} from "@/types/studio";

export interface WorkspaceAssetSnapshot {
  stage1SystemPrompt: string;
  stage1UserPrompt: string;
  stage1FenceData: string;
  stage1DataSnapshot: string;
  stage1KnowledgeBase: string;
  stage1CandidateDomains: string;
  stage1OutputSchema: string;
  stage2SystemPrompt: string;
  stage2UserPrompt: string;
  stage2OutputSchema: string;
  skills: Record<string, string>;
}

export type SnapshotFieldKey = Exclude<keyof WorkspaceAssetSnapshot, "skills">;

export interface SnapshotFieldDef {
  key: SnapshotFieldKey;
  label: string;
  language: "markdown" | "json";
}

export const SNAPSHOT_FIELD_DEFS: readonly SnapshotFieldDef[] = [
  { key: "stage1SystemPrompt", label: "Stage 1 System Prompt", language: "markdown" },
  { key: "stage1UserPrompt", label: "Stage 1 User Prompt", language: "markdown" },
  { key: "stage1FenceData", label: "Stage 1 围栏数据", language: "json" },
  { key: "stage1DataSnapshot", label: "Stage 1 真实数据快照", language: "json" },
  { key: "stage1KnowledgeBase", label: "官方标准知识库", language: "markdown" },
  { key: "stage1CandidateDomains", label: "决策域候选集", language: "markdown" },
  { key: "stage1OutputSchema", label: "Stage 1 输出格式规范", language: "markdown" },
  { key: "stage2SystemPrompt", label: "Stage 2 System Prompt", language: "markdown" },
  { key: "stage2UserPrompt", label: "Stage 2 User Prompt", language: "markdown" },
  { key: "stage2OutputSchema", label: "Stage 2 输出结构规范", language: "markdown" },
] as const;

export interface CachedStage1RunView {
  providerId: string;
  modelId: string;
  params: ModelCallParams;
  result: Stage1Output;
  renderedPrompt: RenderedPrompt;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export type CachedStage2RunView =
  | {
      ok: true;
      slotId: string;
      providerId: string;
      modelId: string;
      params: ModelCallParams;
      result: Stage2Output;
      rawResponse: string;
      latencyMs: number;
      usage: TokenUsage | null;
    }
  | {
      ok: false;
      slotId: string;
      providerId: string;
      modelId: string;
      params: ModelCallParams;
      errorCode: string;
      message: string;
      detail?: string;
      rawContent?: string;
      latencyMs: number;
    };

export interface BranchRuntimeState {
  stage1Result: CachedStage1RunView | null;
  stage1Error: {
    errorCode: string;
    message: string;
    detail?: string;
    rawContent?: string;
  } | null;
  stage2Stage1Result: Stage1Output;
  stage2FenceData: string;
  stage2DataSnapshot: string;
  stage2SkillName: string | null;
  stage2SkillContent: string;
  stage2Locked: boolean;
  stage2LockedInputs: Stage2Inputs | null;
  syncFence: boolean;
  syncSnapshot: boolean;
  skillMatchStatus: "matched" | "missing" | "fallback" | "bare";
  stage2Runs: CachedStage2RunView[];
  stage2LastPrompt: RenderedPrompt | null;
  justSavedGroup: boolean;
}

export interface ChangeSummary {
  changedFields: SnapshotFieldKey[];
  addedSkills: string[];
  modifiedSkills: string[];
  deletedSkills: string[];
  text: string;
}

export interface VcsCommit {
  id: string;
  blobHash: string;
  parentCommitIds: string[];
  branchHint: string;
  authorUserId: string;
  authorUsername: string;
  message: string;
  changeSummary: ChangeSummary;
  createdAt: string;
}

export interface VcsBranch {
  name: string;
  headCommitId: string;
  isProtected: boolean;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface VcsBranchSummary extends VcsBranch {
  aheadCount: number;
  behindCount: number;
  isDirtyForCurrentUser: boolean;
  openMergeRequestId: string | null;
  createdByUsername: string;
}

export interface UserBranchDraft {
  userId: string;
  branchName: string;
  baseCommitId: string;
  snapshot: WorkspaceAssetSnapshot | null;
  runtimeState: BranchRuntimeState | null;
  updatedAt: string;
}

export type MergeRequestStatus = "open" | "merged" | "closed";

export interface VcsMergeRequest {
  id: string;
  sourceBranch: string;
  targetBranch: string;
  authorUserId: string;
  authorUsername: string;
  status: MergeRequestStatus;
  title: string;
  description: string;
  evidenceGroupIds: string[];
  mergedCommitId: string | null;
  reviewerUserId: string | null;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LineDiffEntry {
  type: "context" | "added" | "removed";
  line: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
}

export type AssetDiffStatus = "unchanged" | "added" | "modified" | "deleted";

export interface FieldDiffItem {
  key: SnapshotFieldKey;
  label: string;
  status: "unchanged" | "modified";
  oldValue: string;
  newValue: string;
  lines: LineDiffEntry[];
}

export interface SkillDiffItem {
  fileName: string;
  status: AssetDiffStatus;
  oldValue: string | null;
  newValue: string | null;
  lines: LineDiffEntry[];
}

export interface SnapshotDiff {
  hasChanges: boolean;
  fields: FieldDiffItem[];
  skills: SkillDiffItem[];
  summary: ChangeSummary;
}

export type ConflictType = "modify-modify" | "add-add" | "modify-delete" | "delete-modify";

export interface MergeConflictItem {
  id: string;
  kind: "field" | "skill";
  key: string;
  label: string;
  conflictType: ConflictType;
  baseValue: string | null;
  oursValue: string | null;
  theirsValue: string | null;
}

export interface ConflictResolutionChoice {
  choice: "ours" | "theirs" | "custom";
  customValue?: string | null;
}

export interface ThreeWayMergeResult {
  mergedSnapshot: WorkspaceAssetSnapshot;
  conflicts: MergeConflictItem[];
  hasConflicts: boolean;
}

const BRANCH_NAME_REGEX = /^[\p{L}\p{N}_./-]{2,64}$/u;

export function validateBranchName(rawName: string): string {
  const name = rawName.trim();
  if (
    !BRANCH_NAME_REGEX.test(name) ||
    name.includes("..") ||
    name.startsWith("/") ||
    name.endsWith("/") ||
    name.includes("//") ||
    name.startsWith("-")
  ) {
    throw new AppError(
      "INVALID_BRANCH_NAME",
      "分支名称需为 2–64 个字符，可包含中英文、数字、-、_、/ 或单点，不能含空格或 ..",
      400,
    );
  }
  return name;
}
