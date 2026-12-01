import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const overview = getAppContainer().governance.listMembersAndRequests(ctx.userId);
    return NextResponse.json({ ok: true, ...overview });
  } catch (err) {
    return handleRouteError(err);
  }
}
