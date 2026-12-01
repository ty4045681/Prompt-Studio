import { NextResponse } from "next/server";
import { GatewayError } from "@/lib/server/llm-gateway";
import { ParseModelOutputError } from "@/lib/server/json-parser";
import { SkillValidationError } from "@/lib/server/skill-repository";
import { isAppError } from "@/shared/errors";

export interface ApiErrorBody {
  ok: false;
  errorCode: string;
  message: string;
  detail?: string;
  rawContent?: string;
  data?: Record<string, unknown>;
}

export function apiError(
  status: number,
  errorCode: string,
  message: string,
  extra?: {
    detail?: string;
    rawContent?: string;
    data?: Record<string, unknown>;
  },
): NextResponse<ApiErrorBody> {
  return NextResponse.json(
    {
      ok: false,
      errorCode,
      message,
      ...(extra?.detail ? { detail: extra.detail } : {}),
      ...(extra?.rawContent ? { rawContent: extra.rawContent } : {}),
      ...(extra?.data ? { data: extra.data } : {}),
    },
    { status },
  );
}

export function handleRouteError(err: unknown): NextResponse<ApiErrorBody> {
  if (isAppError(err)) {
    return apiError(err.status, err.code, err.message, {
      detail: err.detail,
      data: err.data,
    });
  }
  if (err instanceof GatewayError) {
    return apiError(err.status, err.code, err.message, { detail: err.detail });
  }
  if (err instanceof ParseModelOutputError) {
    return apiError(422, err.code, err.message, { rawContent: err.rawContent });
  }
  if (err instanceof SkillValidationError) {
    return apiError(err.status, err.code, err.message);
  }
  return apiError(
    500,
    "INTERNAL_ERROR",
    err instanceof Error ? err.message : "服务内部错误",
  );
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new GatewayError("INVALID_JSON", "请求体必须是合法 JSON", 400);
  }
}
