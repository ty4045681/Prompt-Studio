import crypto from "node:crypto";
import { DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS } from "@/lib/constants";
import {
  parseDeviceLabel,
  type SessionRecord,
  type UserRecord,
  type UserRole,
} from "@/modules/identity-session/domain/models";
import {
  TrustUsernameAuthProvider,
  type AuthProvider,
  type SessionStore,
} from "@/modules/identity-session/domain/ports";
import { AppError } from "@/shared/errors";
import type { DomainEvent, EventBus } from "@/shared/event-bus";
import type { UnitOfWork } from "@/shared/sqlite-db";

export interface IdentityServiceConfig {
  initialMainMaintainers: string[];
  idleTimeoutSeconds: number;
}

export interface LoginProvisionContext {
  user: UserRecord;
  isNewUser: boolean;
  nowIso: string;
}

export interface LoginResult {
  user: UserRecord;
  session: SessionRecord;
  rawToken: string;
  isNewUser: boolean;
  evictedSessionCount: number;
}

export interface AuthenticatedSession {
  user: UserRecord;
  session: SessionRecord;
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function parseInitialMainMaintainers(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);
}

export class IdentityService {
  private readonly authProvider: AuthProvider;
  private readonly initialMaintainerSet: Set<string>;
  private readonly idleTimeoutSeconds: number;

  constructor(
    private readonly store: SessionStore,
    private readonly uow: UnitOfWork,
    private readonly eventBus: EventBus,
    config?: Partial<IdentityServiceConfig> & { authProvider?: AuthProvider },
  ) {
    this.authProvider = config?.authProvider ?? new TrustUsernameAuthProvider();
    this.initialMaintainerSet = new Set(
      (config?.initialMainMaintainers ?? []).map((u) => u.trim().toLowerCase()).filter(Boolean),
    );
    this.idleTimeoutSeconds =
      config?.idleTimeoutSeconds && config.idleTimeoutSeconds > 0
        ? config.idleTimeoutSeconds
        : DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS;
  }

  getIdleTimeoutSeconds(): number {
    return this.idleTimeoutSeconds;
  }

  private computeExpiresAt(now: Date): string {
    return new Date(now.getTime() + this.idleTimeoutSeconds * 1000).toISOString();
  }

  login(params: {
    username: string;
    userAgent?: string | null;
    now?: Date;
    onUserProvisionInTx?: (ctx: LoginProvisionContext) => void;
  }): LoginResult {
    const { displayName, usernameKey } = this.authProvider.authenticate({
      username: params.username,
    });
    const now = params.now ?? new Date();
    const nowIso = now.toISOString();
    const expiresAt = this.computeExpiresAt(now);
    const deviceLabel = parseDeviceLabel(params.userAgent);
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashSessionToken(rawToken);
    const newSessionId = crypto.randomUUID();

    const postCommitEvents: DomainEvent[] = [];

    const txResult = this.uow.runInWriteTransaction(() => {
      const existing = this.store.findUserByKey(usernameKey);
      let isNewUser = false;
      let user: UserRecord;

      if (!existing) {
        isNewUser = true;
        const isListedMaintainer = this.initialMaintainerSet.has(usernameKey);
        const shouldAutoBootstrapFirstMaintainer =
          this.initialMaintainerSet.size === 0 && this.store.countUsers() === 0;
        const role: UserRole =
          isListedMaintainer || shouldAutoBootstrapFirstMaintainer
            ? "main_maintainer"
            : "branch_editor";

        user = {
          id: crypto.randomUUID(),
          usernameKey,
          displayName,
          role,
          activeSessionId: newSessionId,
          sessionEpoch: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.store.insertUser(user);
      } else {
        const nextEpoch = existing.sessionEpoch + 1;
        const nextRole: UserRole = this.initialMaintainerSet.has(usernameKey)
          ? "main_maintainer"
          : existing.role;

        this.store.updateUserLoginState({
          userId: existing.id,
          displayName,
          role: nextRole,
          activeSessionId: newSessionId,
          sessionEpoch: nextEpoch,
          updatedAt: nowIso,
        });
        user = {
          ...existing,
          displayName,
          role: nextRole,
          activeSessionId: newSessionId,
          sessionEpoch: nextEpoch,
          updatedAt: nowIso,
        };
      }

      const evictedSessions = this.store.markSessionsEvicted({
        userId: user.id,
        evictedByDevice: deviceLabel,
        evictedAt: nowIso,
      });

      const session: SessionRecord = {
        id: newSessionId,
        userId: user.id,
        tokenHash,
        epoch: user.sessionEpoch,
        status: "active",
        deviceLabel,
        evictedByDevice: null,
        evictedAt: null,
        lastActiveAt: nowIso,
        expiresAt,
        createdAt: nowIso,
      };
      this.store.insertSession(session);

      params.onUserProvisionInTx?.({ user, isNewUser, nowIso });

      for (const evicted of evictedSessions) {
        const eventPayload = {
          userId: user.id,
          username: user.displayName,
          targetSessionId: evicted.id,
          replacedBySessionId: newSessionId,
          replacedByDevice: deviceLabel,
        };
        this.store.insertDomainEvent({
          eventType: "SessionEvictedEvent",
          targetUserId: user.id,
          targetSessionId: evicted.id,
          payloadJson: JSON.stringify(eventPayload),
          createdAt: nowIso,
        });
        postCommitEvents.push({
          type: "SessionEvictedEvent",
          occurredAt: nowIso,
          payload: eventPayload,
        });
      }

      postCommitEvents.push({
        type: "UserLoggedInEvent",
        occurredAt: nowIso,
        payload: {
          userId: user.id,
          username: user.displayName,
          role: user.role,
          sessionId: session.id,
          isNewUser,
        },
      });

      return {
        user,
        session,
        rawToken,
        isNewUser,
        evictedSessionCount: evictedSessions.length,
      };
    });

    for (const ev of postCommitEvents) {
      try {
        this.eventBus.publish(ev);
      } catch (err) {
        console.error("[IdentityService] Failed publishing login event:", err);
      }
    }

    return txResult;
  }

  relogin(params: {
    username: string;
    userAgent?: string | null;
    now?: Date;
    onUserProvisionInTx?: (ctx: LoginProvisionContext) => void;
  }): LoginResult {
    return this.login(params);
  }

  authenticateToken(
    rawToken: string | undefined | null,
    options?: { touchActivity?: boolean; now?: Date },
  ): AuthenticatedSession {
    if (!rawToken || !rawToken.trim()) {
      throw new AppError("AUTH_REQUIRED", "请先登录后再继续操作", 401);
    }
    const tokenHash = hashSessionToken(rawToken.trim());
    const session = this.store.findSessionByTokenHash(tokenHash);
    if (!session) {
      throw new AppError("AUTH_REQUIRED", "登录凭证无效或已失效，请重新登录", 401);
    }

    const user = this.store.findUserById(session.userId);
    if (!user) {
      throw new AppError("AUTH_REQUIRED", "关联账号不存在，请重新登录", 401);
    }

    if (session.status === "evicted" || user.activeSessionId !== session.id) {
      if (session.status === "logged_out") {
        throw new AppError("AUTH_REQUIRED", "当前会话已登出，请重新登录", 401);
      }
      if (session.status === "expired") {
        throw new AppError("SESSION_EXPIRED", "超过 1 小时无操作，已自动登出", 401);
      }
      throw new AppError(
        "SESSION_EVICTED",
        `当前账号已在${session.evictedByDevice ? `「${session.evictedByDevice}」` : "其他设备"}登录`,
        401,
        {
          data: {
            username: user.displayName,
            evictedByDevice: session.evictedByDevice ?? "其他设备",
            evictedAt: session.evictedAt ?? new Date().toISOString(),
          },
        },
      );
    }

    if (session.status === "logged_out") {
      throw new AppError("AUTH_REQUIRED", "当前会话已登出，请重新登录", 401);
    }

    const now = options?.now ?? new Date();
    const nowIso = now.toISOString();

    if (session.status === "expired" || session.expiresAt <= nowIso) {
      let postExpiredEvent: DomainEvent | null = null;
      if (session.status === "active") {
        this.uow.runInWriteTransaction(() => {
          const latestSession = this.store.findSessionByTokenHash(tokenHash);
          if (!latestSession || latestSession.status !== "active") {
            return;
          }
          this.store.clearUserActiveSessionIfMatches({
            userId: user.id,
            sessionId: session.id,
            updatedAt: nowIso,
          });
          this.store.updateSessionStatus(session.id, "expired");
          const payload = { userId: user.id, targetSessionId: session.id };
          this.store.insertDomainEvent({
            eventType: "SessionExpiredEvent",
            targetUserId: user.id,
            targetSessionId: session.id,
            payloadJson: JSON.stringify(payload),
            createdAt: nowIso,
          });
          postExpiredEvent = {
            type: "SessionExpiredEvent",
            occurredAt: nowIso,
            payload,
          };
        });
      }
      if (postExpiredEvent) {
        try {
          this.eventBus.publish(postExpiredEvent);
        } catch (err) {
          console.error("[IdentityService] Failed publishing SessionExpiredEvent:", err);
        }
      }
      throw new AppError("SESSION_EXPIRED", "超过 1 小时无操作，已自动登出", 401);
    }

    if (options?.touchActivity !== false) {
      const nextExpiresAt = this.computeExpiresAt(now);
      const touched = this.uow.runInWriteTransaction(() =>
        this.store.touchSessionIfActive({
          sessionId: session.id,
          nowIso,
          expiresAt: nextExpiresAt,
        }),
      );
      if (!touched) {
        throw new AppError("SESSION_EXPIRED", "会话状态已变更，请重新登录", 401);
      }
      return {
        user,
        session: { ...session, lastActiveAt: nowIso, expiresAt: nextExpiresAt },
      };
    }

    return { user, session };
  }

  heartbeat(rawToken: string | undefined | null, now = new Date()): SessionRecord {
    const auth = this.authenticateToken(rawToken, { touchActivity: true, now });
    return auth.session;
  }

  logout(rawToken: string | undefined | null, now = new Date()): string | null {
    if (!rawToken || !rawToken.trim()) return null;
    const tokenHash = hashSessionToken(rawToken.trim());
    const nowIso = now.toISOString();
    return this.uow.runInWriteTransaction(() => {
      const session = this.store.findSessionByTokenHash(tokenHash);
      if (!session) return null;
      this.store.clearUserActiveSessionIfMatches({
        userId: session.userId,
        sessionId: session.id,
        updatedAt: nowIso,
      });
      if (session.status === "active") {
        this.store.updateSessionStatus(session.id, "logged_out");
      }
      return session.id;
    });
  }

  sweepExpiredSessions(now = new Date()): number {
    const nowIso = now.toISOString();
    const expiredEvents: DomainEvent[] = [];

    const count = this.uow.runInWriteTransaction(() => {
      const expired = this.store.findExpiredActiveSessions(nowIso);
      for (const s of expired) {
        this.store.clearUserActiveSessionIfMatches({
          userId: s.userId,
          sessionId: s.id,
          updatedAt: nowIso,
        });
        this.store.updateSessionStatus(s.id, "expired");
        const payload = { userId: s.userId, targetSessionId: s.id };
        this.store.insertDomainEvent({
          eventType: "SessionExpiredEvent",
          targetUserId: s.userId,
          targetSessionId: s.id,
          payloadJson: JSON.stringify(payload),
          createdAt: nowIso,
        });
        expiredEvents.push({
          type: "SessionExpiredEvent",
          occurredAt: nowIso,
          payload,
        });
      }
      return expired.length;
    });

    for (const ev of expiredEvents) {
      try {
        this.eventBus.publish(ev);
      } catch (err) {
        console.error("[IdentityService] Failed publishing SessionExpiredEvent:", err);
      }
    }
    return count;
  }

  getUserById(userId: string): UserRecord | null {
    return this.store.findUserById(userId);
  }

  listUsers(): UserRecord[] {
    return this.store.listUsers();
  }
}
