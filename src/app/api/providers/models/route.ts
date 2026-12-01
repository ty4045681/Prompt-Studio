import { NextResponse } from "next/server";
import { apiError } from "@/lib/server/api-response";
import {
  GatewayError,
  fetchProviderModels,
  resolveProviderCredentials,
} from "@/lib/server/llm-gateway";
import { resolveRequestContext } from "@/lib/server/request-context";
import { FetchProviderModelsRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function POST(request: Request) {
  resolveRequestContext(request);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "请求体必须是合法 JSON");
  }

  const parsedReq = FetchProviderModelsRequestSchema.safeParse(body);
  if (!parsedReq.success) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      parsedReq.error.issues.map((i) => i.message).join("；"),
    );
  }

  const { providerId, userCredentials } = parsedReq.data;

  try {
    const credentials = resolveProviderCredentials({
      providerId,
      userCredentials,
    });
    const result = await fetchProviderModels({
      providerId,
      credentials,
    });

    return NextResponse.json({
      ok: true,
      providerId: result.providerId,
      models: result.models,
      count: result.models.length,
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return apiError(err.status, err.code, err.message, { detail: err.detail });
    }
    return apiError(
      500,
      "INTERNAL_ERROR",
      err instanceof Error ? err.message : "获取模型列表失败",
    );
  }
}
