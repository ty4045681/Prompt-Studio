import { NextResponse } from "next/server";
import { listPublicProviders } from "@/lib/server/llm-gateway";
import { resolveRequestContext } from "@/lib/server/request-context";

export const runtime = "nodejs";

export async function GET(request: Request) {
  resolveRequestContext(request);
  return NextResponse.json({
    ok: true,
    providers: listPublicProviders(),
  });
}
