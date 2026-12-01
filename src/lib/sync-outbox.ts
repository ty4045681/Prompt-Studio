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
  sender: (args: {
    expectedRevision: number;
    payload: T;
    signal?: AbortSignal;
  }) => Promise<SyncSendResult>;
  onStatusChange?: (status: SyncOutboxStatus) => void;
  onAuthInvalidated?: (
    errorCode: "AUTH_REQUIRED" | "SESSION_EVICTED" | "SESSION_EXPIRED",
    message: string,
    detail?: Record<string, unknown>,
  ) => void;
}

const NON_RETRYABLE_SYNC_ERRORS = new Set([
  "PROTECTED_BRANCH",
  "PAYLOAD_TOO_LARGE",
  "VALIDATION_ERROR",
  "BRANCH_NOT_FOUND",
]);

export class SyncOutbox<T> {
  private revision: number;
  private readonly debounceMs: number;
  private readonly sender: SyncOutboxOptions<T>["sender"];
  private readonly onStatusChange?: SyncOutboxOptions<T>["onStatusChange"];
  private readonly onAuthInvalidated?: SyncOutboxOptions<T>["onAuthInvalidated"];

  private pendingPayload: T | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightPromise: Promise<void> | null = null;
  private activeAbortController: AbortController | null = null;
  private epoch = 0;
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

  private invalidateInFlight(): void {
    this.epoch += 1;
    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch {
        // ignore abort error
      }
      this.activeAbortController = null;
    }
    this.inFlightPromise = null;
  }

  cancelPending(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingPayload = null;
    this.invalidateInFlight();
    this.lastError = null;
    this.emitStatus();
  }

  resetRevision(nextRevision: number): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingPayload = null;
    this.invalidateInFlight();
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
    this.invalidateInFlight();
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

    const runEpoch = this.epoch;
    let p!: Promise<void>;

    const loop = async () => {
      while (runEpoch === this.epoch && !this.frozen && this.pendingPayload !== null) {
        const nextPayload = this.pendingPayload;
        this.pendingPayload = null;
        this.emitStatus();

        let retriedConflict = false;
        while (runEpoch === this.epoch && !this.frozen) {
          const controller = new AbortController();
          this.activeAbortController = controller;
          try {
            const res = await this.sender({
              expectedRevision: this.revision,
              payload: nextPayload,
              signal: controller.signal,
            });
            if (runEpoch !== this.epoch || this.frozen) {
              return;
            }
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
            if (!NON_RETRYABLE_SYNC_ERRORS.has(res.errorCode)) {
              if (this.pendingPayload === null && runEpoch === this.epoch) {
                this.pendingPayload = nextPayload;
              }
            }
            return;
          } catch (err) {
            if (runEpoch !== this.epoch || this.frozen) {
              return;
            }
            this.lastError = err instanceof Error ? err.message : "同步失败";
            if (this.pendingPayload === null) {
              this.pendingPayload = nextPayload;
            }
            return;
          }
        }
      }
    };

    p = loop().finally(() => {
      if (this.inFlightPromise === p) {
        this.inFlightPromise = null;
      }
      if (runEpoch === this.epoch) {
        this.activeAbortController = null;
      }
      this.emitStatus();
    });
    this.inFlightPromise = p;
    this.emitStatus();
    return p;
  }
}
