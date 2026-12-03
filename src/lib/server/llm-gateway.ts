import {
  LLM_REQUEST_TIMEOUT_MS,
  MODEL_FETCH_TIMEOUT_MS,
  PROVIDER_REGISTRY,
} from "@/lib/constants";
import { sanitizeModelParams } from "@/lib/model-params";
import { computeStage2InputHash, renderStage2Prompt } from "@/lib/prompt-engine";
import { ParseModelOutputError, parseStage2Output } from "@/lib/server/json-parser";
import {
  PROVIDER_IDS,
  type ModelCallParams,
  type ProviderId,
  type ProviderPublicInfo,
  type RenderedPrompt,
  type Stage2Inputs,
  type Stage2RunSlot,
  type Stage2SingleModelRunResult,
  type TokenUsage,
} from "@/types/studio";

export interface UserProviderCredentialInput {
  apiKey?: string;
  baseUrl?: string;
}

export interface ResolvedCredentials {
  apiKey: string;
  baseUrl: string;
  keySource: "user" | "env";
}

export class GatewayError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail?: string;

  constructor(code: string, message: string, status = 400, detail?: string) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function listPublicProviders(
  env: Record<string, string | undefined> = process.env,
): ProviderPublicInfo[] {
  return PROVIDER_IDS.map((id) => {
    const def = PROVIDER_REGISTRY[id];
    const envBase = env[def.envBaseUrlName]?.trim();
    const envKey = env[def.envKeyName]?.trim();
    return {
      id: def.id,
      name: def.name,
      hasDefaultKey: Boolean(envKey && envKey.length > 0),
      defaultBaseUrl: (envBase && envBase.length > 0 ? envBase : def.defaultBaseUrl).replace(
        /\/+$/,
        "",
      ),
    };
  });
}

function validateBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GatewayError("INVALID_BASE_URL", `无效的 Base URL 格式：${trimmed}`, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new GatewayError(
      "INVALID_BASE_URL",
      `Base URL 仅支持 http:// 或 https:// 协议：${parsed.protocol}`,
      400,
    );
  }
  return trimmed;
}

export function resolveProviderCredentials(options: {
  providerId: ProviderId;
  userCredentials?: Record<string, UserProviderCredentialInput | undefined>;
  env?: Record<string, string | undefined>;
}): ResolvedCredentials {
  const { providerId, userCredentials, env = process.env } = options;
  const def = PROVIDER_REGISTRY[providerId];
  const userCfg = userCredentials?.[providerId];

  const userKey = userCfg?.apiKey?.trim() ?? "";
  const userBase = userCfg?.baseUrl?.trim() ?? "";

  const envKey = env[def.envKeyName]?.trim() ?? "";
  const envBase = env[def.envBaseUrlName]?.trim() || def.defaultBaseUrl;

  if (userBase.length > 0) {
    // Security boundary: custom baseUrl MUST NEVER borrow .env default key
    if (userKey.length === 0) {
      throw new GatewayError(
        "CUSTOM_BASE_URL_REQUIRES_KEY",
        `${def.name} 已填写自定义 Base URL，为保护服务端默认密钥安全，请同时填写您的个人 API Key。`,
        400,
      );
    }
    return {
      apiKey: userKey,
      baseUrl: validateBaseUrl(userBase),
      keySource: "user",
    };
  }

  const finalBaseUrl = validateBaseUrl(envBase);
  if (userKey.length > 0) {
    return {
      apiKey: userKey,
      baseUrl: finalBaseUrl,
      keySource: "user",
    };
  }

  if (envKey.length > 0) {
    return {
      apiKey: envKey,
      baseUrl: finalBaseUrl,
      keySource: "env",
    };
  }

  throw new GatewayError(
    "MISSING_API_KEY",
    `${def.name} 未配置默认 API Key，请在右上角「模型与 Key」中填写个人 API Key 或配置服务端 .env。`,
    400,
  );
}

function sanitizeErrorSnippet(text: string, apiKey: string): string {
  const withoutKey = apiKey ? text.split(apiKey).join("***") : text;
  return withoutKey.slice(0, 600);
}

function toNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed);
    }
  }
  return undefined;
}

/**
 * Extract normalized token usage including reasoning and cached counts across providers.
 */
export function extractTokenUsage(rawUsage: unknown): TokenUsage | null {
  if (!rawUsage || typeof rawUsage !== "object") {
    return null;
  }

  const record = rawUsage as Record<string, unknown>;
  const promptTokens =
    toNonNegativeInt(record.prompt_tokens) ??
    toNonNegativeInt(record.input_tokens) ??
    0;
  const completionTokens =
    toNonNegativeInt(record.completion_tokens) ??
    toNonNegativeInt(record.output_tokens) ??
    0;
  const upstreamTotal = toNonNegativeInt(record.total_tokens) ?? 0;

  const completionDetails =
    record.completion_tokens_details &&
    typeof record.completion_tokens_details === "object"
      ? (record.completion_tokens_details as Record<string, unknown>)
      : undefined;
  const promptDetails =
    record.prompt_tokens_details &&
    typeof record.prompt_tokens_details === "object"
      ? (record.prompt_tokens_details as Record<string, unknown>)
      : undefined;

  const reasoningTokens =
    toNonNegativeInt(completionDetails?.reasoning_tokens) ??
    toNonNegativeInt(record.reasoning_tokens) ??
    toNonNegativeInt(record.thoughts_token_count);
  const cachedTokens = toNonNegativeInt(promptDetails?.cached_tokens);

  let outputTokens = completionTokens;
  if (reasoningTokens !== undefined && reasoningTokens > 0) {
    if (
      upstreamTotal > 0 &&
      promptTokens + completionTokens + reasoningTokens === upstreamTotal
    ) {
      outputTokens = completionTokens;
    } else if (completionTokens >= reasoningTokens) {
      outputTokens = completionTokens - reasoningTokens;
    } else {
      outputTokens = completionTokens;
    }
  }

  const totalTokens =
    upstreamTotal > 0
      ? upstreamTotal
      : promptTokens + outputTokens + (reasoningTokens ?? 0);

  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: totalTokens,
    ...(reasoningTokens !== undefined ? { reasoning_tokens: reasoningTokens } : {}),
    output_tokens: outputTokens,
    ...(cachedTokens !== undefined ? { cached_tokens: cachedTokens } : {}),
  };
}

export interface ChatCompletionResult {
  content: string;
  reasoningContent: string;
  rawResponse: string;
  usage: TokenUsage | null;
  latencyMs: number;
}

function applyReasoningEffortPayload(
  payload: Record<string, unknown>,
  providerId: ProviderId,
  reasoningEffort: NonNullable<ModelCallParams["reasoningEffort"]>,
): void {
  switch (providerId) {
    case "openrouter":
      payload.reasoning = { effort: reasoningEffort === "off" ? "none" : reasoningEffort };
      return;
    case "openai":
    case "gemini":
      payload.reasoning_effort = reasoningEffort === "off" ? "none" : reasoningEffort;
      return;
    case "deepseek":
    case "doubao":
      if (reasoningEffort === "off") {
        payload.thinking = { type: "disabled" };
      } else {
        payload.thinking = { type: "enabled" };
        payload.reasoning_effort = reasoningEffort;
      }
      return;
    case "qwen":
      if (reasoningEffort === "off") {
        payload.enable_thinking = false;
      } else {
        payload.enable_thinking = true;
        payload.reasoning_effort = reasoningEffort;
      }
      return;
  }
}

/**
 * Build an OpenAI-compatible /chat/completions request payload for the target provider,
 * omitting unset optional parameters so upstream models use their own defaults.
 */
export function buildChatCompletionPayload(options: {
  providerId: ProviderId;
  modelId: string;
  systemPrompt: string;
  userPrompt: string;
  params?: ModelCallParams;
  includeResponseFormat: boolean;
  maxTokensKey?: "max_tokens" | "max_completion_tokens";
}): Record<string, unknown> {
  const {
    providerId,
    modelId,
    systemPrompt,
    userPrompt,
    params,
    includeResponseFormat,
    maxTokensKey,
  } = options;
  const clean = sanitizeModelParams(params);

  const payload: Record<string, unknown> = {
    model: modelId,
    messages: [
      ...(systemPrompt.trim() ? [{ role: "system", content: systemPrompt }] : []),
      { role: "user", content: userPrompt },
    ],
  };

  if (includeResponseFormat) {
    payload.response_format = { type: "json_object" };
  }
  if (clean.temperature !== undefined) {
    payload.temperature = clean.temperature;
  }
  if (clean.topP !== undefined) {
    payload.top_p = clean.topP;
  }
  if (clean.maxTokens !== undefined) {
    const resolvedMaxTokensKey =
      maxTokensKey ?? (providerId === "openai" ? "max_completion_tokens" : "max_tokens");
    payload[resolvedMaxTokensKey] = clean.maxTokens;
  }
  if (clean.presencePenalty !== undefined) {
    payload.presence_penalty = clean.presencePenalty;
  }
  if (clean.frequencyPenalty !== undefined) {
    payload.frequency_penalty = clean.frequencyPenalty;
  }
  if (clean.seed !== undefined) {
    payload.seed = clean.seed;
  }
  if (clean.reasoningEffort !== undefined) {
    applyReasoningEffortPayload(payload, providerId, clean.reasoningEffort);
  }

  return payload;
}

export async function callChatCompletion(options: {
  providerId: ProviderId;
  modelId: string;
  systemPrompt: string;
  userPrompt: string;
  params?: ModelCallParams;
  credentials: ResolvedCredentials;
  fetchImpl?: typeof fetch;
}): Promise<ChatCompletionResult> {
  const {
    providerId,
    modelId,
    systemPrompt,
    userPrompt,
    params,
    credentials,
    fetchImpl = fetch,
  } = options;

  const sanitizedParams = sanitizeModelParams(params);
  const endpoint = `${credentials.baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${credentials.apiKey}`,
  };

  if (providerId === "openrouter") {
    headers["HTTP-Referer"] = "http://localhost:3000";
    headers["X-Title"] = "Car-Rec-Prompt-Studio";
  }

  const sendRequest = async (
    includeResponseFormat: boolean,
    maxTokensKey: "max_tokens" | "max_completion_tokens",
  ) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LLM_REQUEST_TIMEOUT_MS);

    const payload = buildChatCompletionPayload({
      providerId,
      modelId,
      systemPrompt,
      userPrompt,
      params: sanitizedParams,
      includeResponseFormat,
      maxTokensKey,
    });

    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const text = await response.text();
      return { response, text };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new GatewayError(
          "UPSTREAM_TIMEOUT",
          `调用 ${PROVIDER_REGISTRY[providerId].name} (${modelId}) 超时（>${LLM_REQUEST_TIMEOUT_MS / 1000}s）`,
          504,
        );
      }
      throw new GatewayError(
        "UPSTREAM_NETWORK_ERROR",
        `连接 ${PROVIDER_REGISTRY[providerId].name} 失败：${err instanceof Error ? err.message : "网络错误"}`,
        502,
      );
    } finally {
      clearTimeout(timer);
    }
  };

  const startedAt = Date.now();
  let includeResponseFormat = true;
  let maxTokensKey: "max_tokens" | "max_completion_tokens" =
    providerId === "openai" ? "max_completion_tokens" : "max_tokens";
  let maxTokensKeySwapped = false;

  let attempt = await sendRequest(includeResponseFormat, maxTokensKey);

  // Compatibility fallback loop (at most 2 retries / 3 total attempts):
  // strips unsupported response_format or swaps max_completion_tokens <-> max_tokens at most once.
  for (let retries = 0; retries < 2 && attempt.response.status === 400; retries += 1) {
    if (includeResponseFormat && /response_format|json_object/i.test(attempt.text)) {
      includeResponseFormat = false;
      attempt = await sendRequest(includeResponseFormat, maxTokensKey);
      continue;
    }
    if (
      sanitizedParams.maxTokens !== undefined &&
      !maxTokensKeySwapped &&
      /max_completion_tokens|\bmax_tokens\b/i.test(attempt.text)
    ) {
      maxTokensKey =
        maxTokensKey === "max_completion_tokens" ? "max_tokens" : "max_completion_tokens";
      maxTokensKeySwapped = true;
      attempt = await sendRequest(includeResponseFormat, maxTokensKey);
      continue;
    }
    break;
  }

  const latencyMs = Date.now() - startedAt;

  if (!attempt.response.ok) {
    throw new GatewayError(
      "UPSTREAM_ERROR",
      `${PROVIDER_REGISTRY[providerId].name} (${modelId}) 返回 HTTP ${attempt.response.status}`,
      502,
      sanitizeErrorSnippet(attempt.text, credentials.apiKey),
    );
  }

  let parsedBody: Record<string, unknown>;
  try {
    parsedBody = JSON.parse(attempt.text) as Record<string, unknown>;
  } catch {
    throw new GatewayError(
      "UPSTREAM_ERROR",
      `${PROVIDER_REGISTRY[providerId].name} (${modelId}) 返回非 JSON 响应体`,
      502,
      sanitizeErrorSnippet(attempt.text, credentials.apiKey),
    );
  }

  const choices = Array.isArray(parsedBody.choices) ? parsedBody.choices : [];
  const firstChoice = (choices[0] ?? {}) as Record<string, unknown>;
  const message = (firstChoice.message ?? {}) as Record<string, unknown>;

  let content = "";
  if (typeof message.content === "string") {
    content = message.content;
  } else if (Array.isArray(message.content)) {
    content = message.content
      .map((part) =>
        part && typeof part === "object" && "text" in part
          ? String((part as { text?: unknown }).text ?? "")
          : "",
      )
      .join("");
  }

  const reasoningContent =
    typeof message.reasoning_content === "string" ? message.reasoning_content : "";

  const usage = extractTokenUsage(parsedBody.usage);

  return {
    content,
    reasoningContent,
    rawResponse: attempt.text,
    usage,
    latencyMs,
  };
}

/**
 * Query upstream OpenAI-compatible GET /models endpoint to discover available model IDs.
 */
export async function fetchProviderModels(options: {
  providerId: ProviderId;
  credentials: ResolvedCredentials;
  fetchImpl?: typeof fetch;
}): Promise<{ providerId: ProviderId; models: string[] }> {
  const { providerId, credentials, fetchImpl = fetch } = options;
  const endpoint = `${credentials.baseUrl}/models`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${credentials.apiKey}`,
  };

  if (providerId === "openrouter") {
    headers["HTTP-Referer"] = "http://localhost:3000";
    headers["X-Title"] = "Car-Rec-Prompt-Studio";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS);

  let response: Response;
  let text: string;
  try {
    response = await fetchImpl(endpoint, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    text = await response.text();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new GatewayError(
        "UPSTREAM_TIMEOUT",
        `获取 ${PROVIDER_REGISTRY[providerId].name} 模型列表超时（>${MODEL_FETCH_TIMEOUT_MS / 1000}s）`,
        504,
      );
    }
    throw new GatewayError(
      "UPSTREAM_NETWORK_ERROR",
      `连接 ${PROVIDER_REGISTRY[providerId].name} 获取模型列表失败：${err instanceof Error ? err.message : "网络错误"}`,
      502,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new GatewayError(
      "UPSTREAM_ERROR",
      `${PROVIDER_REGISTRY[providerId].name} 获取模型列表返回 HTTP ${response.status}`,
      502,
      sanitizeErrorSnippet(text, credentials.apiKey),
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new GatewayError(
      "UPSTREAM_ERROR",
      `${PROVIDER_REGISTRY[providerId].name} 模型列表返回非 JSON 响应`,
      502,
      sanitizeErrorSnippet(text, credentials.apiKey),
    );
  }

  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Array.isArray((parsed as { data?: unknown }).data)
        ? ((parsed as { data: unknown[] }).data)
        : Array.isArray((parsed as { models?: unknown }).models)
          ? ((parsed as { models: unknown[] }).models)
          : []
      : [];

  const deduped = new Set<string>();
  for (const item of rawList) {
    if (typeof item === "string") {
      const cleaned =
        providerId === "gemini" ? item.trim().replace(/^models\//, "") : item.trim();
      if (cleaned) deduped.add(cleaned);
      continue;
    }
    if (item && typeof item === "object") {
      const rec = item as { id?: unknown; name?: unknown };
      const rawId =
        typeof rec.id === "string"
          ? rec.id
          : typeof rec.name === "string"
            ? rec.name
            : "";
      const cleaned =
        providerId === "gemini" ? rawId.trim().replace(/^models\//, "") : rawId.trim();
      if (cleaned) deduped.add(cleaned);
    }
  }

  const models = Array.from(deduped).sort((a, b) => a.localeCompare(b));
  return { providerId, models };
}

export async function runStage2Batch(options: {
  inputs: Stage2Inputs;
  slots: Stage2RunSlot[];
  userCredentials?: Record<string, UserProviderCredentialInput | undefined>;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<{
  inputHash: string;
  renderedPrompt: RenderedPrompt;
  runs: Stage2SingleModelRunResult[];
}> {
  const {
    inputs,
    slots,
    userCredentials,
    env = process.env,
    fetchImpl = fetch,
  } = options;

  const renderedPrompt = renderStage2Prompt(inputs);
  const inputHash = computeStage2InputHash(inputs);

  const runs = await Promise.all(
    slots.map(async (slot): Promise<Stage2SingleModelRunResult> => {
      const startedAt = Date.now();
      const sanitizedParams = sanitizeModelParams(slot.params);
      try {
        const credentials = resolveProviderCredentials({
          providerId: slot.providerId,
          userCredentials,
          env,
        });
        const completion = await callChatCompletion({
          providerId: slot.providerId,
          modelId: slot.modelId,
          systemPrompt: renderedPrompt.system,
          userPrompt: renderedPrompt.user,
          params: sanitizedParams,
          credentials,
          fetchImpl,
        });
        const parsed = parseStage2Output(completion.content, completion.reasoningContent);
        return {
          ok: true,
          slotId: slot.slotId,
          providerId: slot.providerId,
          modelId: slot.modelId,
          params: sanitizedParams,
          result: parsed,
          rawResponse: completion.rawResponse,
          latencyMs: completion.latencyMs,
          usage: completion.usage,
        };
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        if (err instanceof GatewayError) {
          return {
            ok: false,
            slotId: slot.slotId,
            providerId: slot.providerId,
            modelId: slot.modelId,
            params: sanitizedParams,
            errorCode: err.code,
            message: err.message,
            detail: err.detail,
            latencyMs,
          };
        }
        if (err instanceof ParseModelOutputError) {
          return {
            ok: false,
            slotId: slot.slotId,
            providerId: slot.providerId,
            modelId: slot.modelId,
            params: sanitizedParams,
            errorCode: err.code,
            message: err.message,
            rawContent: err.rawContent,
            latencyMs,
          };
        }
        return {
          ok: false,
          slotId: slot.slotId,
          providerId: slot.providerId,
          modelId: slot.modelId,
          params: sanitizedParams,
          errorCode: "INTERNAL_ERROR",
          message: err instanceof Error ? err.message : "未知错误",
          latencyMs,
        };
      }
    }),
  );

  return { inputHash, renderedPrompt, runs };
}
