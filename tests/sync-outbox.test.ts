import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncOutbox } from "@/lib/sync-outbox";

interface DummyPayload {
  text: string;
}

describe("SyncOutbox", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces rapid debounced edits into one request after 600ms", async () => {
    const sent: Array<{ revision: number; payload: DummyPayload }> = [];
    const outbox = new SyncOutbox<DummyPayload>({
      initialRevision: 1,
      debounceMs: 600,
      sender: async ({ expectedRevision, payload }) => {
        sent.push({ revision: expectedRevision, payload });
        return { ok: true, revision: expectedRevision + 1 };
      },
    });

    outbox.scheduleDebounced({ text: "a" });
    vi.advanceTimersByTime(300);
    outbox.scheduleDebounced({ text: "ab" });
    vi.advanceTimersByTime(300);
    outbox.scheduleDebounced({ text: "abc" });
    expect(sent).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(600);
    expect(sent).toEqual([{ revision: 1, payload: { text: "abc" } }]);
    expect(outbox.getStatus().revision).toBe(2);
  });

  it("coalesces in-flight edits and flushes follow-up with new revision before logout", async () => {
    let resolveFirst!: (val: { ok: true; revision: number }) => void;
    const sent: Array<{ revision: number; text: string }> = [];
    let callIdx = 0;

    const outbox = new SyncOutbox<DummyPayload>({
      initialRevision: 1,
      debounceMs: 600,
      sender: ({ expectedRevision, payload }) => {
        callIdx++;
        sent.push({ revision: expectedRevision, text: payload.text });
        if (callIdx === 1) {
          return new Promise((res) => {
            resolveFirst = res;
          });
        }
        return Promise.resolve({ ok: true, revision: expectedRevision + 1 });
      },
    });

    const p1 = outbox.flushNow({ text: "v1" });
    expect(sent).toEqual([{ revision: 1, text: "v1" }]);

    // While request #1 is in flight, user edits twice and clicks Logout
    outbox.scheduleDebounced({ text: "v2" });
    outbox.scheduleDebounced({ text: "v3" });
    const logoutFlushPromise = outbox.flushBeforeLogout(3000);

    // Finish request #1 -> automatically sends coalesced v3 with revision 2
    resolveFirst({ ok: true, revision: 2 });
    await p1;
    await logoutFlushPromise;

    expect(sent).toEqual([
      { revision: 1, text: "v1" },
      { revision: 2, text: "v3" },
    ]);
    expect(outbox.getStatus().revision).toBe(3);
    expect(outbox.getStatus().hasPending).toBe(false);
  });

  it("retries once on WORKSPACE_REVISION_CONFLICT and freezes on SESSION_EVICTED", async () => {
    let attempts = 0;
    const outbox = new SyncOutbox<DummyPayload>({
      initialRevision: 1,
      sender: async ({ expectedRevision }) => {
        attempts++;
        if (attempts === 1) {
          return {
            ok: false,
            errorCode: "WORKSPACE_REVISION_CONFLICT",
            message: "conflict",
            currentRevision: 5,
          };
        }
        return { ok: true, revision: expectedRevision + 1 };
      },
    });

    await outbox.flushNow({ text: "hello" });
    expect(attempts).toBe(2);
    expect(outbox.getStatus().revision).toBe(6);

    const invalidated: string[] = [];
    const outboxEvicted = new SyncOutbox<DummyPayload>({
      initialRevision: 1,
      sender: async () => ({
        ok: false,
        errorCode: "SESSION_EVICTED",
        message: "evicted",
      }),
      onAuthInvalidated: (code) => invalidated.push(code),
    });

    await outboxEvicted.flushNow({ text: "stale" });
    expect(invalidated).toEqual(["SESSION_EVICTED"]);
    expect(outboxEvicted.getStatus().frozen).toBe(true);
  });

  it("cancels pending debounceTimer and stale payload when resetRevision is called", async () => {
    const sent: Array<{ revision: number; text: string }> = [];
    const outbox = new SyncOutbox<DummyPayload>({
      initialRevision: 1,
      debounceMs: 600,
      sender: async ({ expectedRevision, payload }) => {
        sent.push({ revision: expectedRevision, text: payload.text });
        return { ok: true, revision: expectedRevision + 1 };
      },
    });

    outbox.scheduleDebounced({ text: "stale-edit-before-discard" });
    expect(outbox.getStatus().hasPending).toBe(true);

    outbox.resetRevision(4);
    expect(outbox.getStatus().revision).toBe(4);
    expect(outbox.getStatus().hasPending).toBe(false);

    await vi.advanceTimersByTimeAsync(1200);
    expect(sent).toHaveLength(0);
  });

  it("invalidates stale in-flight responses via epoch on resetRevision and retains failed payloads on network errors (C3)", async () => {
    let resolveStale!: (val: { ok: false; errorCode: "WORKSPACE_REVISION_CONFLICT"; message: string; currentRevision: number }) => void;
    const sent: Array<{ revision: number; text: string }> = [];
    let callCount = 0;

    const outbox = new SyncOutbox<DummyPayload>({
      initialRevision: 5,
      sender: ({ expectedRevision, payload }) => {
        callCount++;
        sent.push({ revision: expectedRevision, text: payload.text });
        if (callCount === 1) {
          return new Promise((res) => {
            resolveStale = res;
          });
        }
        if (payload.text === "fail-network") {
          return Promise.reject(new Error("network down"));
        }
        return Promise.resolve({ ok: true, revision: expectedRevision + 1 });
      },
    });

    // Start in-flight save on old branch with revision 5
    const pStale = outbox.flushNow({ text: "old-branch-payload" });
    expect(sent).toEqual([{ revision: 5, text: "old-branch-payload" }]);

    // User switches branch / loads bootstrap -> resetRevision(7)
    outbox.resetRevision(7);

    // Old in-flight returns 409 currentRevision=7 -> MUST NOT retry old-branch-payload with revision 7!
    resolveStale({
      ok: false,
      errorCode: "WORKSPACE_REVISION_CONFLICT",
      message: "conflict",
      currentRevision: 7,
    });
    await pStale;
    expect(sent).toHaveLength(1);
    expect(outbox.getStatus().revision).toBe(7);

    // Network error retains payload so subsequent flushNow() retries it cleanly
    await outbox.flushNow({ text: "fail-network" });
    expect(outbox.getStatus().hasPending).toBe(true);
    expect(outbox.getStatus().lastError).toBe("network down");

    // Reconnect flush retries the retained payload without losing edits
    await outbox.flushNow({ text: "recovered-payload" });
    expect(outbox.getStatus().hasPending).toBe(false);
    expect(outbox.getStatus().revision).toBe(8);

    // cancelPending clears debounced timer without freezing
    outbox.scheduleDebounced({ text: "discarded-draft" });
    expect(outbox.getStatus().hasPending).toBe(true);
    outbox.cancelPending();
    expect(outbox.getStatus().hasPending).toBe(false);
    expect(outbox.getStatus().frozen).toBe(false);
  });
});
