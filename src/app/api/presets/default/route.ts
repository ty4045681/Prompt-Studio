import { NextResponse } from "next/server";
import { DEFAULT_PRESET_RESPONSE } from "@/lib/presets";
import { resolveRequestContext } from "@/lib/server/request-context";
import { getSkillRepository } from "@/lib/server/skill-repository";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const ctx = resolveRequestContext(request);
  const skillRepo = getSkillRepository();
  await skillRepo.seedDefaults(ctx.tenantId);
  const skills = await skillRepo.list(ctx.tenantId);

  return NextResponse.json({
    ok: true,
    preset: DEFAULT_PRESET_RESPONSE,
    skills,
  });
}
