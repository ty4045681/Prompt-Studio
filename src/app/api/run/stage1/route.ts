import { NextResponse } from "next/server";
import { sanitizeModelParams } from "@/lib/model-params";
import { renderStage1Prompt } from "@/lib/prompt-engine";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { parseStage1Output } from "@/lib/server/json-parser";
import {
  callChatCompletion,
  resolveProviderCredentials,
} from "@/lib/server/llm-gateway";
import {
  assertHasSessionCookie,
  requireRequestContext,
  resolveEffectiveUserCredentials,
} from "@/lib/server/request-context";
import { Stage1RunRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });

    const parsedReq = Stage1RunRequestSchema.safeParse(body);
    if (!parsedReq.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsedReq.error.issues.map((i) => i.message).join("；"),
      );
    }

    const { inputs, target, params, userCredentials } = parsedReq.data;
    const sanitizedParams = sanitizeModelParams(params);

    const renderedPrompt = renderStage1Prompt(inputs);
    const effectiveCreds = resolveEffectiveUserCredentials(
      ctx.userId,
      userCredentials,
      [target.providerId],
    );

    const credentials = resolveProviderCredentials({
      providerId: target.providerId,
      userCredentials: effectiveCreds,
    });

    const completion = await callChatCompletion({
      providerId: target.providerId,
      modelId: target.modelId,
      systemPrompt: renderedPrompt.system,
      userPrompt: renderedPrompt.user,
      params: sanitizedParams,
      credentials,
    });

    const result = parseStage1Output(completion.content, completion.reasoningContent);

    return NextResponse.json({
      ok: true,
      providerId: target.providerId,
      modelId: target.modelId,
      params: sanitizedParams,
      result,
      renderedPrompt,
      rawResponse: completion.rawResponse,
      latencyMs: completion.latencyMs,
      usage: completion.usage,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
