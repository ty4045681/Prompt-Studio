export type AppErrorCode =
  | "INVALID_JSON"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR"
  | "INVALID_USERNAME"
  | "AUTH_REQUIRED"
  | "SESSION_EVICTED"
  | "SESSION_EXPIRED"
  | "FORBIDDEN_MAIN_ROLE"
  | "FORBIDDEN_BRANCH_DELETE"
  | "WORKSPACE_REVISION_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "CUSTOM_BASE_URL_REQUIRES_KEY"
  | "INVALID_BASE_URL"
  | "MISSING_API_KEY"
  | "CIPHER_UNAVAILABLE"
  | "PROTECTED_BRANCH"
  | "INVALID_BRANCH_NAME"
  | "BRANCH_EXISTS"
  | "BRANCH_NOT_FOUND"
  | "BRANCH_IN_USE"
  | "BRANCH_HEAD_CONFLICT"
  | "NOTHING_TO_COMMIT"
  | "DIRTY_DRAFT_REQUIRES_COMMIT"
  | "MERGE_CONFLICT"
  | "COMMIT_NOT_FOUND"
  | "MR_NOT_FOUND"
  | "MR_ALREADY_OPEN"
  | "MR_NOT_OPEN"
  | "PENDING_REQUEST_EXISTS"
  | "ALREADY_MAIN_MAINTAINER"
  | "REQUEST_NOT_FOUND"
  | "REQUEST_ALREADY_HANDLED"
  | "LAST_MAINTAINER_PROTECTED"
  | "USER_NOT_FOUND"
  | "GROUP_NOT_FOUND"
  | "RUN_NOT_FOUND"
  | "SKILL_NOT_FOUND"
  | "SKILL_EXISTS"
  | "DB_BUSY_RETRY";

export class AppError extends Error {
  readonly code: AppErrorCode | string;
  readonly status: number;
  readonly detail?: string;
  readonly data?: Record<string, unknown>;

  constructor(
    code: AppErrorCode | string,
    message: string,
    status = 400,
    options?: { detail?: string; data?: Record<string, unknown> },
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.detail = options?.detail;
    this.data = options?.data;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
