import crypto from "node:crypto";
import type {
  GovernanceAuditLog,
  GovernanceMemberView,
  RoleUpgradeRequest,
} from "@/modules/governance/domain/models";
import type { SqliteGovernanceRepository } from "@/modules/governance/infrastructure/sqlite-governance-repository";
import type { UserRole } from "@/modules/identity-session/domain/models";
import { AppError } from "@/shared/errors";
import type { DomainEvent, EventBus } from "@/shared/event-bus";
import type { UnitOfWork } from "@/shared/sqlite-db";

export interface GovernanceOverview {
  members: GovernanceMemberView[];
  requests: RoleUpgradeRequest[];
  myPendingRequest: RoleUpgradeRequest | null;
  auditLogs: GovernanceAuditLog[];
  maintainerCount: number;
}

export class GovernanceService {
  constructor(
    private readonly repo: SqliteGovernanceRepository,
    private readonly uow: UnitOfWork,
    private readonly eventBus: EventBus,
  ) {}

  listMembersAndRequests(currentUserId: string): GovernanceOverview {
    const me = this.repo.findUser(currentUserId);
    const members = this.repo.listMembers();
    const maintainerCount = members.filter((m) => m.role === "main_maintainer").length;
    const allRequests = this.repo.listRequests(50);
    const myPendingRequest = this.repo.findPendingRequestByUser(currentUserId);
    const requests =
      me?.role === "main_maintainer"
        ? allRequests
        : allRequests.filter((r) => r.userId === currentUserId);
    const auditLogs = me?.role === "main_maintainer" ? this.repo.listAuditLogs(50) : [];

    return {
      members,
      requests,
      myPendingRequest,
      auditLogs,
      maintainerCount,
    };
  }

  submitUpgradeRequest(params: { userId: string; sessionId?: string; reason: string }): RoleUpgradeRequest {
    const reason = params.reason.trim();
    if (!reason || reason.length < 2 || reason.length > 240) {
      throw new AppError(
        "VALIDATION_ERROR",
        "申请理由需为 2–240 个字符",
        400,
      );
    }

    return this.uow.runInWriteTransaction(() => {
      const user = this.repo.findUser(params.userId);
      if (!user) {
        throw new AppError("USER_NOT_FOUND", "用户不存在", 404);
      }
      if (params.sessionId && user.activeSessionId !== params.sessionId) {
        throw new AppError("SESSION_EVICTED", "当前设备会话已失效，请重新登录", 401);
      }
      if (user.role === "main_maintainer") {
        throw new AppError(
          "ALREADY_MAIN_MAINTAINER",
          "您已是主干维护者，无需重复申请",
          409,
        );
      }
      if (this.repo.findPendingRequestByUser(params.userId)) {
        throw new AppError(
          "PENDING_REQUEST_EXISTS",
          "您已有待审批的主干权限申请，请等待主干维护者处理",
          409,
        );
      }

      const nowIso = new Date().toISOString();
      const id = `req-${crypto.randomUUID().slice(0, 8)}`;
      this.repo.insertUpgradeRequest({
        id,
        userId: params.userId,
        reason,
        createdAt: nowIso,
      });
      this.repo.insertAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorUserId: params.userId,
        targetUserId: params.userId,
        action: "request_upgrade",
        fromRole: user.role,
        toRole: user.role,
        note: reason,
        createdAt: nowIso,
      });
      return this.repo.findRequestById(id)!;
    });
  }

  reviewUpgradeRequest(params: {
    reviewerUserId: string;
    sessionId?: string;
    requestId: string;
    decision: "approved" | "rejected";
    reviewNote?: string;
  }): RoleUpgradeRequest {
    let postEvent: DomainEvent | null = null;

    const updated = this.uow.runInWriteTransaction(() => {
      const reviewer = this.repo.findUser(params.reviewerUserId);
      if (params.sessionId && (!reviewer || reviewer.activeSessionId !== params.sessionId)) {
        throw new AppError("SESSION_EVICTED", "当前设备会话已失效，请重新登录", 401);
      }
      if (!reviewer || reviewer.role !== "main_maintainer") {
        throw new AppError(
          "FORBIDDEN_MAIN_ROLE",
          "仅主干维护者可以审批主干权限申请",
          403,
        );
      }

      const req = this.repo.findRequestById(params.requestId);
      if (!req) {
        throw new AppError("REQUEST_NOT_FOUND", "未找到对应的升级申请", 404);
      }
      if (req.status !== "pending") {
        throw new AppError("REQUEST_ALREADY_HANDLED", "该升级申请已处理", 409);
      }

      const target = this.repo.findUser(req.userId);
      if (!target) {
        throw new AppError("USER_NOT_FOUND", "申请人账号不存在", 404);
      }

      const nowIso = new Date().toISOString();
      const note = params.reviewNote?.trim() || null;

      if (params.decision === "approved" && target.role !== "main_maintainer") {
        this.repo.updateUserRole(target.id, "main_maintainer", nowIso);
      }

      this.repo.updateUpgradeRequestStatus({
        id: req.id,
        status: params.decision,
        reviewerUserId: reviewer.id,
        reviewNote: note,
        updatedAt: nowIso,
      });

      this.repo.insertAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorUserId: reviewer.id,
        targetUserId: target.id,
        action: params.decision === "approved" ? "approve_upgrade" : "reject_upgrade",
        fromRole: target.role,
        toRole: params.decision === "approved" ? "main_maintainer" : target.role,
        note,
        createdAt: nowIso,
      });

      if (params.decision === "approved") {
        const payload = {
          targetUserId: target.id,
          targetUsername: target.displayName,
          newRole: "main_maintainer" as const,
          actorUserId: reviewer.id,
          actorUsername: reviewer.displayName,
        };
        this.repo.insertDomainEvent({
          eventType: "RoleChangedEvent",
          targetUserId: target.id,
          targetSessionId: null,
          payloadJson: JSON.stringify(payload),
          createdAt: nowIso,
        });
        postEvent = {
          type: "RoleChangedEvent",
          occurredAt: nowIso,
          payload,
        };
      }

      return this.repo.findRequestById(req.id)!;
    });

    if (postEvent) {
      try {
        this.eventBus.publish(postEvent);
      } catch (err) {
        console.error("[GovernanceService] Failed publishing role event:", err);
      }
    }

    return updated;
  }

  setMemberRole(params: {
    actorUserId: string;
    sessionId?: string;
    targetUserId: string;
    newRole: UserRole;
    note?: string;
  }): { userId: string; role: UserRole } {
    let postEvent: DomainEvent | null = null;

    const res = this.uow.runInWriteTransaction(() => {
      const actor = this.repo.findUser(params.actorUserId);
      if (params.sessionId && (!actor || actor.activeSessionId !== params.sessionId)) {
        throw new AppError("SESSION_EVICTED", "当前设备会话已失效，请重新登录", 401);
      }
      if (!actor || actor.role !== "main_maintainer") {
        throw new AppError(
          "FORBIDDEN_MAIN_ROLE",
          "仅主干维护者可以调整成员权限",
          403,
        );
      }
      const target = this.repo.findUser(params.targetUserId);
      if (!target) {
        throw new AppError("USER_NOT_FOUND", "目标成员不存在", 404);
      }
      if (target.role === params.newRole) {
        return { userId: target.id, role: target.role };
      }

      if (target.role === "main_maintainer" && params.newRole === "branch_editor") {
        const maintainerCount = this.repo.countMainMaintainers();
        if (maintainerCount <= 1) {
          throw new AppError(
            "LAST_MAINTAINER_PROTECTED",
            "系统至少需要保留 1 名主干维护者，请先指定其他主干维护者后再撤销",
            409,
          );
        }
      }

      const nowIso = new Date().toISOString();
      this.repo.updateUserRole(target.id, params.newRole, nowIso);

      // If promoting manually and user has a pending request, mark it approved
      if (params.newRole === "main_maintainer") {
        const pending = this.repo.findPendingRequestByUser(target.id);
        if (pending) {
          this.repo.updateUpgradeRequestStatus({
            id: pending.id,
            status: "approved",
            reviewerUserId: actor.id,
            reviewNote: params.note?.trim() || "管理员直接授权升级",
            updatedAt: nowIso,
          });
        }
      }

      this.repo.insertAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorUserId: actor.id,
        targetUserId: target.id,
        action: params.newRole === "main_maintainer" ? "grant_main" : "revoke_main",
        fromRole: target.role,
        toRole: params.newRole,
        note: params.note?.trim() || null,
        createdAt: nowIso,
      });

      const payload = {
        targetUserId: target.id,
        targetUsername: target.displayName,
        newRole: params.newRole,
        actorUserId: actor.id,
        actorUsername: actor.displayName,
      };
      this.repo.insertDomainEvent({
        eventType: "RoleChangedEvent",
        targetUserId: target.id,
        targetSessionId: null,
        payloadJson: JSON.stringify(payload),
        createdAt: nowIso,
      });
      postEvent = {
        type: "RoleChangedEvent",
        occurredAt: nowIso,
        payload,
      };

      return { userId: target.id, role: params.newRole };
    });

    if (postEvent) {
      try {
        this.eventBus.publish(postEvent);
      } catch (err) {
        console.error("[GovernanceService] Failed publishing role event:", err);
      }
    }

    return res;
  }
}
