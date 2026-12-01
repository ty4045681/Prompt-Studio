import { NextResponse } from "next/server";
import { apiError, handleRouteError } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    assertHasSessionCookie(request);
    let seq: number | undefined;
    try {
      const body = (await request.json()) as { seq?: unknown };
      if (body?.seq !== undefined) {
        if (typeof body.seq !== "number" || !Number.isSafeInteger(body.seq) || body.seq < 0) {
          return apiError(400, "VALIDATION_ERROR", "无效的通知序号");
        }
        seq = body.seq;
      }
    } catch {
      // empty body allowed
    }
    const ctx = requireRequestContext(request, { touchActivity: false });
    const cursor = getAppContainer().notifications.ackLive(ctx.userId, seq);
    return NextResponse.json({ ok: true, cursor });
  } catch (err) {
    return handleRouteError(err);
  }
}
