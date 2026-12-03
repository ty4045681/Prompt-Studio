import type { ProviderDefinition, ProviderId } from "@/types/studio";

export const LLM_REQUEST_TIMEOUT_MS = 90_000;
export const MODEL_FETCH_TIMEOUT_MS = 15_000;
export const STAGE2_MAX_PARALLEL_MODELS = 4;
export const BULK_ADD_REMOTE_CAP = 30;
export const DEFAULT_TEMPERATURE = 0.2;
export const MAX_SKILL_FILE_BYTES = 524_288; // 512 KB

export const SESSION_COOKIE_NAME = "studio_session";
export const DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS = 3600;
export const WORKSPACE_AUTOSAVE_DEBOUNCE_MS = 600;
export const ACTIVITY_HEARTBEAT_INTERVAL_MS = 60_000;
export const SESSION_SWEEP_INTERVAL_MS = 60_000;
export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;
export const MAX_SSE_CONNECTIONS_PER_SESSION = 4;
export const MAX_WORKSPACE_STATE_BYTES = 4_194_304; // 4 MB
export const LIVE_RAW_RESPONSE_CACHE_CHARS = 65_536; // 64 KB
export const LOGOUT_FLUSH_TIMEOUT_MS = 3_000;
export const SQLITE_BUSY_TIMEOUT_MS = 5_000;

export const PROVIDER_REGISTRY: Record<ProviderId, ProviderDefinition> = {
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    envKeyName: "OPENROUTER_API_KEY",
    envBaseUrlName: "OPENROUTER_BASE_URL",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    envKeyName: "OPENAI_API_KEY",
    envBaseUrlName: "OPENAI_BASE_URL",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    envKeyName: "DEEPSEEK_API_KEY",
    envBaseUrlName: "DEEPSEEK_BASE_URL",
    defaultBaseUrl: "https://api.deepseek.com/v1",
  },
  qwen: {
    id: "qwen",
    name: "通义千问（百炼）",
    envKeyName: "QWEN_API_KEY",
    envBaseUrlName: "QWEN_BASE_URL",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  },
  doubao: {
    id: "doubao",
    name: "豆包（火山方舟）",
    envKeyName: "DOUBAO_API_KEY",
    envBaseUrlName: "DOUBAO_BASE_URL",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    envKeyName: "GEMINI_API_KEY",
    envBaseUrlName: "GEMINI_BASE_URL",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
};

export const STAGE1_VARIABLES = [
  { key: "fence_data", label: "围栏数据" },
  { key: "data_snapshot", label: "真实数据快照" },
  { key: "knowledge_base", label: "官方标准知识库" },
  { key: "candidate_domains", label: "决策域候选集" },
  { key: "output_schema", label: "输出格式规范" },
] as const;

export const STAGE2_VARIABLES = [
  { key: "stage1_result", label: "Stage 1 结果" },
  { key: "skill_doc", label: "Skill 文档" },
  { key: "fence_data", label: "围栏数据" },
  { key: "data_snapshot", label: "真实数据快照" },
  { key: "output_schema", label: "输出结构规范" },
] as const;
