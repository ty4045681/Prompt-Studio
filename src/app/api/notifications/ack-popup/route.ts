import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: true });
    let seq: number | undefined;
    try {
      const body = (await request.json()) as { seq?: number };
      if (typeof body?.seq === "number") seq = body.seq;
    } catch {
      // empty body allowed
    }
    const cursor = getAppContainer().notifications.ackPopup(ctx.userId, seq);
    return NextResponse.json({ ok: true, cursor });
  } catch (err) {
    return handleRouteError(err);
  }
}
