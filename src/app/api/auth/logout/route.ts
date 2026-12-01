import { NextResponse } from "next/server";
import { handleRouteError } from "@/lib/server/api-response";
import {
  buildSessionCookieHeader,
  extractSessionToken,
} from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const token = extractSessionToken(request);
    const container = getAppContainer();
    const sessionId = container.identity.logout(token);
    if (sessionId) {
      container.sseHub.closeSession(sessionId);
    }
    const response = NextResponse.json({ ok: true });
    response.headers.set(
      "Set-Cookie",
      buildSessionCookieHeader("", { clear: true }),
    );
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
