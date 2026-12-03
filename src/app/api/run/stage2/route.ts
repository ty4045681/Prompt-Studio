import { NextResponse } from "next/server";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { runStage2Batch } from "@/lib/server/llm-gateway";
import {
  assertHasSessionCookie,
  requireRequestContext,
  resolveEffectiveUserCredentials,
} from "@/lib/server/request-context";
import { Stage2RunRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });

    const parsedReq = Stage2RunRequestSchema.safeParse(body);
    if (!parsedReq.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsedReq.error.issues.map((i) => i.message).join("；"),
      );
    }

    const { inputs, slots, userCredentials } = parsedReq.data;

    const effectiveCreds = resolveEffectiveUserCredentials(
      ctx.userId,
      userCredentials,
      Array.from(new Set(slots.map((s) => s.providerId))),
    );
    const batch = await runStage2Batch({
      inputs,
      slots,
      userCredentials: effectiveCreds,
    });

    return NextResponse.json({
      ok: true,
      ...batch,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
