import { NextResponse } from "next/server";
import { apiError, handleRouteError, parseJsonBody } from "@/lib/server/api-response";
import {
  fetchProviderModels,
  resolveProviderCredentials,
} from "@/lib/server/llm-gateway";
import {
  requireRequestContext,
  resolveEffectiveUserCredentials,
} from "@/lib/server/request-context";
import { FetchProviderModelsRequestSchema } from "@/types/studio";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    // Model discovery does not reset idle timeout unless triggered explicitly elsewhere
    const ctx = requireRequestContext(request, { touchActivity: false });
    const body = await parseJsonBody(request);

    const parsedReq = FetchProviderModelsRequestSchema.safeParse(body);
    if (!parsedReq.success) {
      return apiError(
        400,
        "VALIDATION_ERROR",
        parsedReq.error.issues.map((i) => i.message).join("；"),
      );
    }

    const { providerId, userCredentials } = parsedReq.data;
    const effectiveCreds = resolveEffectiveUserCredentials(
      ctx.userId,
      userCredentials,
      [providerId],
    );
    const credentials = resolveProviderCredentials({
      providerId,
      userCredentials: effectiveCreds,
    });
    const result = await fetchProviderModels({
      providerId,
      credentials,
    });

    return NextResponse.json({
      ok: true,
      providerId: result.providerId,
      models: result.models,
      count: result.models.length,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
