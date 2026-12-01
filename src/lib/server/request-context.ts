import type { RequestContext } from "@/types/studio";

/**
 * Extension seam for multi-tenant SSO / OAuth / RBAC authentication.
 * Currently resolves a single-tenant local context; future auth middleware
 * only needs to replace this resolver without touching downstream handlers.
 */
export function resolveRequestContext(_request?: Request): RequestContext {
  return {
    tenantId: "default",
    workspaceId: "default",
    actorId: "local",
    roles: ["admin"],
  };
}
