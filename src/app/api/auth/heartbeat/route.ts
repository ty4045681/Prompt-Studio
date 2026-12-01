import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import { extractSessionToken } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const token = extractSessionToken(request);
    const session = getAppContainer().identity.heartbeat(token);
    return NextResponse.json({
      ok: true,
      expiresAt: session.expiresAt,
      lastActiveAt: session.lastActiveAt,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
