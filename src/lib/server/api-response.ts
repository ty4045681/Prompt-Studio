import { NextResponse } from "next/server";

export interface ApiErrorBody {
  ok: false;
  errorCode: string;
  message: string;
  detail?: string;
  rawContent?: string;
}

export function apiError(
  status: number,
  errorCode: string,
  message: string,
  extra?: { detail?: string; rawContent?: string },
): NextResponse<ApiErrorBody> {
  return NextResponse.json(
    {
      ok: false,
      errorCode,
      message,
      ...(extra?.detail ? { detail: extra.detail } : {}),
      ...(extra?.rawContent ? { rawContent: extra.rawContent } : {}),
    },
    { status },
  );
}
