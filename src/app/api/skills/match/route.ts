import { NextResponse } from "next/server";
import { resolveRequestContext } from "@/lib/server/request-context";
import { getSkillRepository } from "@/lib/server/skill-repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const ctx = resolveRequestContext(request);
  const url = new URL(request.url);
  const domain = url.searchParams.get("domain") ?? "";
  const repo = getSkillRepository();
  await repo.seedDefaults(ctx.tenantId);
  const match = await repo.matchByDomain(ctx.tenantId, domain);

  return NextResponse.json({
    ok: true,
    ...match,
  });
}
