import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import { assertHasSessionCookie, requireRequestContext } from "@/lib/server/request-context";
import { getAppContainer } from "@/shared/app-container";
import { PROVIDER_IDS, type ProviderId } from "@/types/studio";

export const runtime = "nodejs";

const ProviderPatchItemSchema = z.object({
  apiKey: z.string().optional(),
  keepExistingKey: z.boolean().optional(),
  clearKey: z.boolean().optional(),
  baseUrl: z.string().optional(),
  customModels: z.array(z.string()).optional(),
});

const PutProvidersSchema = z.object({
  overrides: z.record(z.string(), ProviderPatchItemSchema),
});

export async function GET(request: Request) {
  try {
    const ctx = requireRequestContext(request, { touchActivity: false });
    const providers = getAppContainer().workspace.listUserProviderConfigs(ctx.userId);
    return NextResponse.json({
      ok: true,
      providers,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(request: Request) {
  try {
    assertHasSessionCookie(request);
    const body = await parseJsonBody(request);
    const ctx = requireRequestContext(request, { touchActivity: true });
    const parsed = PutProvidersSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "VALIDATION_ERROR", "渠道配置格式无效");
    }

    const filtered: Partial<Record<ProviderId, z.infer<typeof ProviderPatchItemSchema>>> = {};
    for (const id of PROVIDER_IDS) {
      if (parsed.data.overrides[id]) {
        filtered[id] = parsed.data.overrides[id];
      }
    }

    const providers = getAppContainer().workspace.saveUserProviderConfig(
      ctx.userId,
      filtered,
      ctx.sessionId,
    );
    return NextResponse.json({
      ok: true,
      providers,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
