import { AppError } from "@/shared/errors";

export type UserRole = "branch_editor" | "main_maintainer";

export type SessionStatus = "active" | "evicted" | "expired" | "logged_out";

export interface UserRecord {
  id: string;
  usernameKey: string;
  displayName: string;
  role: UserRole;
  activeSessionId: string | null;
  sessionEpoch: number;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  epoch: number;
  status: SessionStatus;
  deviceLabel: string;
  evictedByDevice: string | null;
  evictedAt: string | null;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
}

const USERNAME_PATTERN = /^[\p{L}\p{N}_.-]{2,32}$/u;

export function validateUsername(raw: string): {
  displayName: string;
  usernameKey: string;
} {
  const displayName = raw.trim();
  if (
    !USERNAME_PATTERN.test(displayName) ||
    displayName.includes("..") ||
    /^\.+$/.test(displayName) ||
    displayName.startsWith(".") ||
    displayName.endsWith(".")
  ) {
    throw new AppError(
      "INVALID_USERNAME",
      "用户名需为 2–32 个字符，支持中英文、数字、下划线、短横线或单点号（不能含空格或 ..）",
      400,
    );
  }
  return {
    displayName,
    usernameKey: displayName.toLowerCase(),
  };
}

export function parseDeviceLabel(userAgent?: string | null): string {
  const ua = (userAgent ?? "").trim();
  if (!ua) return "未知设备";
  const os = /iPhone/i.test(ua)
    ? "iPhone"
    : /iPad/i.test(ua)
      ? "iPad"
      : /Android/i.test(ua)
        ? "Android"
        : /Macintosh|Mac OS X/i.test(ua)
          ? "Mac"
          : /Windows/i.test(ua)
            ? "Windows PC"
            : /Linux/i.test(ua)
              ? "Linux"
              : "浏览器";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Chrome\//i.test(ua)
      ? "Chrome"
      : /Firefox\//i.test(ua)
        ? "Firefox"
        : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
          ? "Safari"
          : "Web";
  return `${os} · ${browser}`;
}
