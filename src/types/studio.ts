import { z } from "zod";
import { STAGE2_MAX_PARALLEL_MODELS } from "@/lib/constants";
import {
  ModelCallParamsSchema,
  REASONING_EFFORT_VALUES,
  type ModelCallParams,
  type ReasoningEffort,
} from "@/lib/model-params";

export {
  ModelCallParamsSchema,
  REASONING_EFFORT_VALUES,
  type ModelCallParams,
  type ReasoningEffort,
};

export const PROVIDER_IDS = [
  "openrouter",
  "openai",
  "deepseek",
  "qwen",
  "doubao",
  "gemini",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface RequestContext {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  userId?: string;
  username?: string;
  sessionId?: string;
  role?: "branch_editor" | "main_maintainer";
  roles: string[];
}

export interface AuthenticatedRequestContext extends RequestContext {
  userId: string;
  username: string;
  sessionId: string;
  sessionExpiresAt?: string;
  role: "branch_editor" | "main_maintainer";
}

export interface ProviderDefinition {
  id: ProviderId;
  name: string;
  envKeyName: string;
  envBaseUrlName: string;
  defaultBaseUrl: string;
}

export interface ProviderPublicInfo {
  id: ProviderId;
  name: string;
  hasDefaultKey: boolean;
  defaultBaseUrl: string;
  hasUserKey?: boolean;
  keyMask?: string;
  customBaseUrl?: string;
  customModels?: string[];
}

export interface ProviderUserOverride {
  apiKey?: string;
  baseUrl?: string;
  customModels: string[];
}

export type ProviderUserOverridesMap = Partial<Record<ProviderId, ProviderUserOverride>>;

export interface ModelTarget {
  providerId: ProviderId;
  modelId: string;
}

export interface Stage2RunSlot {
  slotId: string;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
}

export interface Stage1Inputs {
  systemPrompt: string;
  userPrompt: string;
  fenceData: string;
  dataSnapshot: string;
  knowledgeBase: string;
  candidateDomains: string;
  outputSchema: string;
}

export interface Stage1Output {
  thinking_process: string;
  recommended_scene: string;
  recommended_domain: string;
}

export interface Stage2Inputs {
  stage1Result: Stage1Output;
  systemPrompt: string;
  userPrompt: string;
  skillName: string | null;
  skillContent: string;
  fenceData: string;
  dataSnapshot: string;
  outputSchema: string;
}

export interface Stage2Output {
  thinking_process: string;
  selected_tool: string;
  card_title: string;
  card_body: string;
  card_buttons: string[];
  broadcast_text: string;
  urgency_level: string;
  reminder_level: string;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  reasoning_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
}

export interface RenderedPrompt {
  system: string;
  user: string;
  usedVariables: string[];
  appendedVariables: string[];
}

export interface Stage1RunSuccess {
  ok: true;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  result: Stage1Output;
  renderedPrompt: RenderedPrompt;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface Stage2SingleModelSuccess {
  ok: true;
  slotId: string;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  result: Stage2Output;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
}

export interface Stage2SingleModelFailure {
  ok: false;
  slotId: string;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  errorCode: string;
  message: string;
  detail?: string;
  rawContent?: string;
  latencyMs: number;
}

export type Stage2SingleModelRunResult =
  | Stage2SingleModelSuccess
  | Stage2SingleModelFailure;

export interface SkillMeta {
  name: string;
  fileName: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface SkillDocument extends SkillMeta {
  content: string;
}

export interface SkillMatchResult {
  domain: string;
  normalizedName: string;
  matched: boolean;
  skill: SkillDocument | null;
}

export type LifecycleStatus = "draft" | "pending_review" | "approved" | "published";

export interface ExperimentRun {
  id: string;
  groupHash: string;
  tenantId: string;
  createdBy: string;
  providerId: ProviderId;
  modelId: string;
  params: ModelCallParams;
  stage1Model: string;
  stage2Output: Stage2Output;
  renderedPrompt: RenderedPrompt;
  rawResponse: string;
  latencyMs: number;
  usage: TokenUsage | null;
  createdAt: string;
}

export interface ComparisonGroup {
  id: string;
  inputHash: string;
  tenantId: string;
  createdBy: string;
  ownerUserId: string;
  ownerUsername: string;
  branchName: string;
  baseCommitId?: string | null;
  lifecycleStatus: LifecycleStatus;
  publishedVersion?: string | null;
  title: string;
  stage1Inputs: Stage1Inputs;
  stage1Output: Stage1Output;
  stage2Inputs: Stage2Inputs;
  createdAt: string;
  updatedAt: string;
  runs: ExperimentRun[];
}

export interface PromptBundle {
  bundleVersion: "2.0";
  groupHash: string;
  title: string;
  lifecycleStatus: LifecycleStatus;
  exportedAt: string;
  stage1: {
    inputs: Stage1Inputs;
    output: Stage1Output;
  };
  stage2: {
    inputs: Stage2Inputs;
  };
  runs: Array<{
    id: string;
    providerId: ProviderId;
    modelId: string;
    params: ModelCallParams;
    stage1Model: string;
    stage2Output: Stage2Output;
    latencyMs: number;
    usage: TokenUsage | null;
    createdAt: string;
  }>;
}

export interface DefaultPresetResponse {
  stage1: Stage1Inputs;
  stage2: {
    systemPrompt: string;
    userPrompt: string;
    outputSchema: string;
  };
  defaultSkillCount: number;
}

// --- Zod Validation Schemas ---

export const ProviderIdSchema = z.enum(PROVIDER_IDS);

export const UserProviderCredentialSchema = z.object({
  apiKey: z.string().optional(),
  baseUrl: z.string().optional(),
});

export const UserCredentialsMapSchema = z
  .record(z.string(), UserProviderCredentialSchema)
  .optional();

export const ModelTargetSchema = z.object({
  providerId: ProviderIdSchema,
  modelId: z.string().trim().min(1, "模型 ID 不能为空"),
});

export const Stage2RunSlotSchema = z.object({
  slotId: z.string().trim().min(1, "槽位 ID 不能为空"),
  providerId: ProviderIdSchema,
  modelId: z.string().trim().min(1, "模型 ID 不能为空"),
  params: ModelCallParamsSchema.default({}),
});

export const Stage1InputsSchema = z.object({
  systemPrompt: z.string(),
  userPrompt: z.string(),
  fenceData: z.string(),
  dataSnapshot: z.string(),
  knowledgeBase: z.string(),
  candidateDomains: z.string(),
  outputSchema: z.string(),
});

export const Stage1OutputSchema = z.object({
  thinking_process: z.string().min(1, "Stage 1 思考过程不能为空"),
  recommended_scene: z.string().min(1, "推荐场景不能为空"),
  recommended_domain: z.string().min(1, "推荐的决策域不能为空"),
});

export const Stage2InputsSchema = z.object({
  stage1Result: Stage1OutputSchema,
  systemPrompt: z.string(),
  userPrompt: z.string(),
  skillName: z.string().nullable(),
  skillContent: z.string(),
  fenceData: z.string(),
  dataSnapshot: z.string(),
  outputSchema: z.string(),
});

export const Stage2OutputSchema = z.object({
  thinking_process: z.string().min(1, "Stage 2 思考过程不能为空"),
  selected_tool: z.string().min(1, "选择的工具不能为空"),
  card_title: z.string().min(1, "卡片标题不能为空"),
  card_body: z.string().min(1, "卡片正文不能为空"),
  card_buttons: z.array(z.string()),
  broadcast_text: z.string().min(1, "播报文本不能为空"),
  urgency_level: z.string().min(1, "紧急程度不能为空"),
  reminder_level: z.string().min(1, "提醒等级不能为空"),
});

export const Stage1RunRequestSchema = z.object({
  inputs: Stage1InputsSchema,
  target: ModelTargetSchema,
  params: ModelCallParamsSchema.optional(),
  userCredentials: UserCredentialsMapSchema,
});

export const Stage2RunRequestSchema = z.object({
  inputs: Stage2InputsSchema,
  slots: z
    .array(Stage2RunSlotSchema)
    .min(1, "请至少配置 1 个运行槽位")
    .max(
      STAGE2_MAX_PARALLEL_MODELS,
      `单次最多并行对比 ${STAGE2_MAX_PARALLEL_MODELS} 个槽位`,
    )
    .refine(
      (slots) => new Set(slots.map((slot) => slot.slotId)).size === slots.length,
      { message: "并行槽位 slotId 不能重复" },
    ),
  userCredentials: UserCredentialsMapSchema,
});

export const SaveExperimentRequestSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  branchName: z.string().trim().min(1).max(64).optional(),
  baseCommitId: z.string().trim().min(1).max(64).optional(),
  stage1Inputs: Stage1InputsSchema,
  stage1Output: Stage1OutputSchema,
  stage2Inputs: Stage2InputsSchema,
  runs: z
    .array(
      z.object({
        providerId: ProviderIdSchema,
        modelId: z.string().trim().min(1),
        params: ModelCallParamsSchema,
        stage1Model: z.string().trim().min(1),
        stage2Output: Stage2OutputSchema,
        renderedPrompt: z.object({
          system: z.string(),
          user: z.string(),
          usedVariables: z.array(z.string()),
          appendedVariables: z.array(z.string()),
        }),
        rawResponse: z.string(),
        latencyMs: z.number().nonnegative(),
        usage: z
          .object({
            prompt_tokens: z.number().nonnegative(),
            completion_tokens: z.number().nonnegative(),
            total_tokens: z.number().nonnegative(),
            reasoning_tokens: z.number().nonnegative().optional(),
            output_tokens: z.number().nonnegative().optional(),
            cached_tokens: z.number().nonnegative().optional(),
          })
          .nullable(),
      }),
    )
    .min(1),
});

export const FetchProviderModelsRequestSchema = z.object({
  providerId: ProviderIdSchema,
  userCredentials: UserCredentialsMapSchema,
});

export const RenameGroupRequestSchema = z.object({
  title: z.string().trim().min(1, "对比组名称不能为空").max(120, "名称不超过 120 字"),
});
