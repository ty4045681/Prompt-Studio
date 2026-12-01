import { NextResponse } from "next/server";
import { DEFAULT_TEMPERATURE } from "@/lib/constants";
import { apiError } from "@/lib/server/api-response";
import { runStage2Batch } from "@/lib/server/llm-gateway";
import { resolveRequestContext } from "@/lib/server/request-context";
import { Stage2RunRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function POST(request: Request) {
  resolveRequestContext(request);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "INVALID_JSON", "请求体必须是合法 JSON");
  }

  const parsedReq = Stage2RunRequestSchema.safeParse(body);
  if (!parsedReq.success) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      parsedReq.error.issues.map((i) => i.message).join("；"),
    );
  }

  const {
    inputs,
    targets,
    temperature = DEFAULT_TEMPERATURE,
    userCredentials,
  } = parsedReq.data;

  const batch = await runStage2Batch({
    inputs,
    targets,
    temperature,
    userCredentials,
  });

  return NextResponse.json({
    ok: true,
    ...batch,
  });
}
