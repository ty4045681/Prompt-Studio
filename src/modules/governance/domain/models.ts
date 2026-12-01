import type { UserRole } from "@/modules/identity-session/domain/models";

export type RoleCapability =
  | "canViewMain"
  | "canEditBranches"
  | "canCreateMergeRequest"
  | "canRequestUpgrade"
  | "canMergeMain"
  | "canManageRoles";

const BRANCH_EDITOR_CAPS: readonly RoleCapability[] = [
  "canViewMain",
  "canEditBranches",
  "canCreateMergeRequest",
  "canRequestUpgrade",
];

const MAIN_MAINTAINER_CAPS: readonly RoleCapability[] = [
  ...BRANCH_EDITOR_CAPS,
  "canMergeMain",
  "canManageRoles",
];

export const ROLE_CAPABILITIES: Record<UserRole, readonly RoleCapability[]> = {
  branch_editor: BRANCH_EDITOR_CAPS,
  main_maintainer: MAIN_MAINTAINER_CAPS,
};

export function hasCapability(role: UserRole, capability: RoleCapability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}

export type UpgradeRequestStatus = "pending" | "approved" | "rejected";

export interface RoleUpgradeRequest {
  id: string;
  userId: string;
  username: string;
  reason: string;
  status: UpgradeRequestStatus;
  reviewerUserId: string | null;
  reviewerUsername: string | null;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GovernanceAuditLog {
  id: string;
  actorUserId: string;
  actorUsername: string;
  targetUserId: string;
  targetUsername: string;
  action: "request_upgrade" | "approve_upgrade" | "reject_upgrade" | "grant_main" | "revoke_main";
  fromRole: UserRole | null;
  toRole: UserRole | null;
  note: string | null;
  createdAt: string;
}

export interface GovernanceMemberView {
  id: string;
  displayName: string;
  role: UserRole;
  isOnline: boolean;
  createdAt: string;
}
