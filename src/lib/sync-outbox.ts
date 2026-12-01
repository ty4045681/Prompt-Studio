import {
  LOGOUT_FLUSH_TIMEOUT_MS,
  WORKSPACE_AUTOSAVE_DEBOUNCE_MS,
} from "@/lib/constants";

export type SyncSendResult =
  | { ok: true; revision: number }
  | {
      ok: false;
      errorCode: string;
      message: string;
      currentRevision?: number;
      detail?: Record<string, unknown>;
    };

export interface SyncOutboxStatus {
  revision: number;
  inFlight: boolean;
  hasPending: boolean;
  frozen: boolean;
  lastError: string | null;
  lastSavedAt: number | null;
}

export interface SyncOutboxOptions<T> {
  initialRevision: number;
  debounceMs?: number;
  sender: (args: { expectedRevision: number; payload: T }) => Promise<SyncSendResult>;
  onStatusChange?: (status: SyncOutboxStatus) => void;
  onAuthInvalidated?: (
    errorCode: "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED",
    message: string,
    detail?: Record<string, unknown>,
  ) => void;
}

export class SyncOutbox<T> {
  private revision: number;
  private readonly debounceMs: number;
  private readonly sender: SyncOutboxOptions<T>["sender"];
  private readonly onStatusChange?: SyncOutboxOptions<T>["onStatusChange"];
  private readonly onAuthInvalidated?: SyncOutboxOptions<T>["onAuthInvalidated"];

  private pendingPayload: T | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightPromise: Promise<void> | null = null;
  private frozen = false;
  private lastError: string | null = null;
  private lastSavedAt: number | null = null;

  constructor(options: SyncOutboxOptions<T>) {
    this.revision = options.initialRevision;
    this.debounceMs = options.debounceMs ?? WORKSPACE_AUTOSAVE_DEBOUNCE_MS;
    this.sender = options.sender;
    this.onStatusChange = options.onStatusChange;
    this.onAuthInvalidated = options.onAuthInvalidated;
  }

  getStatus(): SyncOutboxStatus {
    return {
      revision: this.revision,
      inFlight: this.inFlightPromise !== null,
      hasPending: this.pendingPayload !== null,
      frozen: this.frozen,
      lastError: this.lastError,
      lastSavedAt: this.lastSavedAt,
    };
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }

  resetRevision(nextRevision: number): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingPayload = null;
    this.revision = nextRevision;
    this.frozen = false;
    this.lastError = null;
    this.emitStatus();
  }

  freeze(): void {
    this.frozen = true;
    this.pendingPayload = null;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.emitStatus();
  }

  scheduleDebounced(payload: T): void {
    if (this.frozen) return;
    this.pendingPayload = payload;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.drain();
    }, this.debounceMs);
    this.emitStatus();
  }

  flushNow(payload?: T): Promise<void> {
    if (this.frozen) return Promise.resolve();
    if (payload !== undefined) {
      this.pendingPayload = payload;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    return this.drain();
  }

  async flushBeforeLogout(timeoutMs = LOGOUT_FLUSH_TIMEOUT_MS): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (!this.pendingPayload && !this.inFlightPromise) {
      return;
    }
    const flushPromise = this.drain();
    await Promise.race([
      flushPromise,
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  private drain(): Promise<void> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }
    if (this.frozen || this.pendingPayload === null) {
      return Promise.resolve();
    }

    const loop = async () => {
      while (!this.frozen && this.pendingPayload !== null) {
        const nextPayload = this.pendingPayload;
        this.pendingPayload = null;
        this.emitStatus();

        let retriedConflict = false;
        while (true) {
          try {
            const res = await this.sender({
              expectedRevision: this.revision,
              payload: nextPayload,
            });
            if (res.ok) {
              this.revision = res.revision;
              this.lastError = null;
              this.lastSavedAt = Date.now();
              break;
            }
            if (
              res.errorCode === "AUTH_REQUIRED" ||
              res.errorCode === "SESSION_EVICTED" ||
              res.errorCode === "SESSION_EXPIRED"
            ) {
              this.freeze();
              this.onAuthInvalidated?.(
                res.errorCode,
                res.message,
                res.detail,
              );
              return;
            }
            if (
              res.errorCode === "WORKSPACE_REVISION_CONFLICT" &&
              typeof res.currentRevision === "number" &&
              !retriedConflict
            ) {
              retriedConflict = true;
              this.revision = res.currentRevision;
              continue;
            }
            this.lastError = res.message;
            break;
          } catch (err) {
            this.lastError = err instanceof Error ? err.message : "同步失败";
            break;
          }
        }
      }
    };

    const p = loop().finally(() => {
      this.inFlightPromise = null;
      this.emitStatus();
    });
    this.inFlightPromise = p;
    this.emitStatus();
    return p;
  }
}
