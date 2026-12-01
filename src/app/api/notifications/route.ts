import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const summary = getAppContainer().notifications.listNotifications(ctx.userId, 40);
    return NextResponse.json({
      ok: true,
      ...summary,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
