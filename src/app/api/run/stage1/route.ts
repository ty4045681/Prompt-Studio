import { NextResponse } from "next/server";
import { DEFAULT_TEMPERATURE } from "@/lib/constants";
import { renderStage1Prompt } from "@/lib/prompt-engine";
import { apiError } from "@/lib/server/api-response";
import { ParseModelOutputError, parseStage1Output } from "@/lib/server/json-parser";
import {
  GatewayError,
  callChatCompletion,
  resolveProviderCredentials,
} from "@/lib/server/llm-gateway";
import { resolveRequestContext } from "@/lib/server/request-context";
import { Stage1RunRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function POST(request: Request) {
  resolveRequestContext(request);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "请求体必须是合法 JSON");
  }

  const parsedReq = Stage1RunRequestSchema.safeParse(body);
  if (!parsedReq.success) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      parsedReq.error.issues.map((i) => i.message).join("；"),
    );
  }

  const {
    inputs,
    target,
    temperature = DEFAULT_TEMPERATURE,
    userCredentials,
  } = parsedReq.data;

  const renderedPrompt = renderStage1Prompt(inputs);

  try {
    const credentials = resolveProviderCredentials({
      providerId: target.providerId,
      userCredentials,
    });

    const completion = await callChatCompletion({
      providerId: target.providerId,
      modelId: target.modelId,
      systemPrompt: renderedPrompt.system,
      userPrompt: renderedPrompt.user,
      temperature,
      credentials,
    });

    const result = parseStage1Output(completion.content, completion.reasoningContent);

    return NextResponse.json({
      ok: true,
      providerId: target.providerId,
      modelId: target.modelId,
      result,
      renderedPrompt,
      rawResponse: completion.rawResponse,
      latencyMs: completion.latencyMs,
      usage: completion.usage,
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return apiError(err.status, err.code, err.message, { detail: err.detail });
    }
    if (err instanceof ParseModelOutputError) {
      return apiError(422, err.code, err.message, { rawContent: err.rawContent });
    }
    return apiError(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "Stage 1 执行失败",
    );
  }
}
