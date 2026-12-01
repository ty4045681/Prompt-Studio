import { SESSION_COOKIE_NAME } from "@/lib/constants";
import type { UserRole } from "@/modules/identity-session/domain/models";
import { getAppContainer } from "@/shared/app-container";
import { AppError } from "@/shared/errors";
import type {
  AuthenticatedRequestContext,
  ProviderId,
  RequestContext,
} from "@/types/studio";

export function extractSessionToken(request?: Request): string | null {
  if (!request) return null;
  const cookieHeader = request.headers.get("cookie") ?? "";
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const raw = part.slice(idx + 1).trim();
      if (!raw) return null;
      try {
        return decodeURIComponent(raw);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function assertHasSessionCookie(request: Request): void {
  if (!extractSessionToken(request)) {
    throw new AppError("AUTH_REQUIRED", "请先登录后再继续操作", 401);
  }
}

export function buildSessionCookieHeader(
  rawToken: string,
  options?: { clear?: boolean; maxAgeSeconds?: number },
): string {
  const secure = process.env.COOKIE_SECURE === "true" ? "; Secure" : "";
  if (options?.clear) {
    return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }
  const maxAge = options?.maxAgeSeconds
    ? `; Max-Age=${options.maxAgeSeconds}`
    : "";
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax${maxAge}${secure}`;
}

export function requireRequestContext(
  request: Request,
  options?: { touchActivity?: boolean; requireRole?: UserRole },
): AuthenticatedRequestContext {
  const token = extractSessionToken(request);
  const container = getAppContainer();
  const auth = container.identity.authenticateToken(token, {
    touchActivity: options?.touchActivity ?? true,
  });

  if (options?.requireRole === "main_maintainer" && auth.user.role !== "main_maintainer") {
    throw new AppError(
      "FORBIDDEN_MAIN_ROLE",
      "仅主干维护者可以执行此操作，请先申请主干权限",
      403,
    );
  }

  return {
    tenantId: "default",
    workspaceId: "default",
    actorId: auth.user.id,
    userId: auth.user.id,
    username: auth.user.displayName,
    sessionId: auth.session.id,
    sessionExpiresAt: auth.session.expiresAt,
    role: auth.user.role,
    roles: [auth.user.role],
  };
}

export function resolveEffectiveUserCredentials(
  userId: string,
  clientOverrides?: Record<string, { apiKey?: string; baseUrl?: string } | undefined>,
  providerIds?: ProviderId[],
): Record<string, { apiKey?: string; baseUrl?: string }> {
  const container = getAppContainer();
  const stored = container.workspace.resolveServerUserCredentials(userId, providerIds);
  if (!clientOverrides) return stored;

  const merged: Record<string, { apiKey?: string; baseUrl?: string }> = { ...stored };
  for (const [providerId, clientCfg] of Object.entries(clientOverrides)) {
    if (!clientCfg) continue;
    const prev = merged[providerId] ?? {};
    const apiKey = clientCfg.apiKey?.trim() || prev.apiKey;
    const baseUrl = clientCfg.baseUrl?.trim() || prev.baseUrl;
    if (apiKey || baseUrl) {
      merged[providerId] = {
        ...(apiKey ? { apiKey } : {}),
        ...(baseUrl ? { baseUrl } : {}),
      };
    }
  }
  return merged;
}

/**
 * Backward-compatible synchronous context resolver.
 */
export function resolveRequestContext(request?: Request): RequestContext {
  if (request) {
    return requireRequestContext(request);
  }
  return {
    tenantId: "default",
    workspaceId: "default",
    actorId: "local",
    userId: "local",
    username: "local",
    sessionId: "local",
    role: "main_maintainer",
    roles: ["admin", "main_maintainer"],
  };
}
