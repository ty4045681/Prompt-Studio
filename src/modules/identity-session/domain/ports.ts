import {
  validateUsername,
  type SessionRecord,
  type SessionStatus,
  type UserRecord,
  type UserRole,
} from "@/modules/identity-session/domain/models";

export interface AuthProvider {
  authenticate(input: { username: string }): {
    displayName: string;
    usernameKey: string;
  };
}

export class TrustUsernameAuthProvider implements AuthProvider {
  authenticate(input: { username: string }): {
    displayName: string;
    usernameKey: string;
  } {
    return validateUsername(input.username);
  }
}

export interface SessionStore {
  countUsers(): number;
  findUserByKey(usernameKey: string): UserRecord | null;
  findUserById(userId: string): UserRecord | null;
  listUsers(): UserRecord[];
  insertUser(user: UserRecord): void;
  updateUserLoginState(params: {
    userId: string;
    displayName: string;
    role: UserRole;
    activeSessionId: string;
    sessionEpoch: number;
    updatedAt: string;
  }): void;
  findSessionByTokenHash(tokenHash: string): SessionRecord | null;
  findActiveSessionsByUserId(userId: string): SessionRecord[];
  markSessionsEvicted(params: {
    userId: string;
    evictedByDevice: string;
    evictedAt: string;
  }): SessionRecord[];
  insertSession(session: SessionRecord): void;
  touchSessionIfActive(params: {
    sessionId: string;
    nowIso: string;
    expiresAt: string;
  }): boolean;
  updateSessionStatus(sessionId: string, status: SessionStatus): void;
  clearUserActiveSessionIfMatches(params: {
    userId: string;
    sessionId: string;
    updatedAt: string;
  }): void;
  findExpiredActiveSessions(nowIso: string): SessionRecord[];
  insertDomainEvent(params: {
    eventType: string;
    targetUserId: string | null;
    targetSessionId: string | null;
    payloadJson: string;
    createdAt: string;
  }): void;
}
