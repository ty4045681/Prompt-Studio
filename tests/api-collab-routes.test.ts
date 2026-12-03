import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getSession } from "@/app/api/auth/session/route";
import { POST as postLogin } from "@/app/api/auth/login/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { POST as postHeartbeat } from "@/app/api/auth/heartbeat/route";
import { GET as getBootstrap } from "@/app/api/workspace/bootstrap/route";
import { PUT as putWorkspaceState } from "@/app/api/workspace/state/route";
import { GET as getProviders, PUT as putProviders } from "@/app/api/providers/route";
import { GET as getSkills, POST as postSkills } from "@/app/api/skills/route";
import { GET as matchSkill } from "@/app/api/skills/match/route";
import { POST as postCommit } from "@/app/api/vcs/branch-commit/route";
import { POST as postDynamicCommit } from "@/app/api/vcs/branches/[name]/commit/route";
import { POST as postCreateMr } from "@/app/api/vcs/merge-requests/route";
import { POST as postMergeMr } from "@/app/api/vcs/merge-requests/[id]/merge/route";
import { POST as postUpgradeReq } from "@/app/api/governance/upgrade-requests/route";
import { PATCH as patchUpgradeReq } from "@/app/api/governance/upgrade-requests/[id]/route";
import { GET as getNotifications } from "@/app/api/notifications/route";
import { POST as postAckLive } from "@/app/api/notifications/ack-live/route";
import { GET as getEventStream } from "@/app/api/events/stream/route";
import { SESSION_COOKIE_NAME } from "@/lib/constants";
import { createAppContainer, setAppContainerForTesting } from "@/shared/app-container";

function extractCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match ? `${SESSION_COOKIE_NAME}=${match[1]}` : "";
}

function makeReq(
  url: string,
  options?: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> },
): Request {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) };
  if (options?.cookie) {
    headers.cookie = options.cookie;
  }
  if (options?.body !== undefined && !(options.body instanceof FormData)) {
    headers["content-type"] = "application/json";
  }
  return new Request(url, {
    method: options?.method ?? "GET",
    headers,
    body:
      options?.body === undefined
        ? undefined
        : options.body instanceof FormData
          ? options.body
          : JSON.stringify(options.body),
  });
}

describe("collaboration API routes", () => {
  let tmpDir: string;
  let skillsDir: string;
  let container: ReturnType<typeof createAppContainer>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "api-collab-"));
    skillsDir = path.join(tmpDir, "skills");
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, "充电规划域.md"), "# 初始充电", "utf8");
    container = createAppContainer({
      dbPath: path.join(tmpDir, "studio.db"),
      defaultSkillsDir: skillsDir,
      appSecretKey: "api-route-test-secret-key-12345",
      enableIdleSweepTimer: false,
    });
    setAppContainerForTesting(container);
  });

  afterEach(() => {
    setAppContainerForTesting(null);
    container.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces login cookie, single-device eviction, and encrypted provider keys", async () => {
    const unauthRes = await getBootstrap(makeReq("http://localhost/api/workspace/bootstrap"));
    expect(unauthRes.status).toBe(401);
    const unauthJson = await unauthRes.json();
    expect(unauthJson.errorCode).toBe("AUTH_REQUIRED");

    const loginRes1 = await postLogin(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { username: "Alice" },
      }),
    );
    expect(loginRes1.status).toBe(200);
    const cookie1 = extractCookie(loginRes1);
    expect(cookie1).toContain(`${SESSION_COOKIE_NAME}=`);

    // Save personal encrypted key
    const putProvRes = await putProviders(
      makeReq("http://localhost/api/providers", {
        method: "PUT",
        cookie: cookie1,
        body: {
          overrides: {
            openai: { apiKey: "sk-alice-secret-1234", customModels: ["gpt-4.1"] },
          },
        },
      }),
    );
    expect(putProvRes.status).toBe(200);
    const provListRes = await getProviders(
      makeReq("http://localhost/api/providers", { cookie: cookie1 }),
    );
    const provListText = await provListRes.text();
    expect(provListText).not.toContain("sk-alice-secret-1234");
    expect(provListText).toContain("sk-****1234");

    // Second device login evicts cookie1
    const loginRes2 = await postLogin(
      makeReq("http://localhost/api/auth/login", {
        method: "POST",
        body: { username: "alice" },
      }),
    );
    const cookie2 = extractCookie(loginRes2);
    expect(cookie2).not.toBe(cookie1);

    const evictedRes = await getSession(
      makeReq("http://localhost/api/auth/session", { cookie: cookie1 }),
    );
    expect(evictedRes.status).toBe(401);
    expect((await evictedRes.json()).errorCode).toBe("SESSION_EVICTED");

    // Device 2 resumes workspace state & providers cleanly
    const boot2 = await getBootstrap(
      makeReq("http://localhost/api/workspace/bootstrap", { cookie: cookie2 }),
    );
    expect(boot2.status).toBe(200);
    const boot2Json = await boot2.json();
    expect(boot2Json.workspaceState.activeBranch).toBe("work/alice");

    const saveRes = await putWorkspaceState(
      makeReq("http://localhost/api/workspace/state", {
        method: "PUT",
        cookie: cookie2,
        body: {
          expectedRevision: boot2Json.workspaceState.revision,
          state: { ...boot2Json.workspaceState, stage1Params: { temperature: 0.6 } },
        },
      }),
    );
    expect(saveRes.status).toBe(200);
    const saveJson = await saveRes.json();
    expect(saveJson.workspaceState.stage1Params).toEqual({ temperature: 0.6 });
    expect("stage1Temp" in saveJson.workspaceState).toBe(false);
    expect("stage2Temp" in saveJson.workspaceState).toBe(false);
    expect("stage2MultiTargets" in saveJson.workspaceState).toBe(false);

    const hbRes = await postHeartbeat(
      makeReq("http://localhost/api/auth/heartbeat", { method: "POST", cookie: cookie2 }),
    );
    expect(hbRes.status).toBe(200);

    const logoutRes = await postLogout(
      makeReq("http://localhost/api/auth/logout", { method: "POST", cookie: cookie2 }),
    );
    expect(logoutRes.status).toBe(200);
  });

  it("routes skills by active branch, runs MR approval & merge to main, and surfaces notifications + SSE", async () => {
    const aliceLogin = await postLogin(
      makeReq("http://localhost/api/auth/login", { method: "POST", body: { username: "Alice" } }),
    );
    const aliceCookie = extractCookie(aliceLogin);

    const bobLogin = await postLogin(
      makeReq("http://localhost/api/auth/login", { method: "POST", body: { username: "Bob" } }),
    );
    const bobCookie = extractCookie(bobLogin);

    // Bob updates a skill on his branch work/bob
    const saveSkillRes = await postSkills(
      makeReq("http://localhost/api/skills", {
        method: "POST",
        cookie: bobCookie,
        body: { name: "充电规划域", content: "# Bob 新版充电规划", overwrite: true },
      }),
    );
    expect(saveSkillRes.status).toBe(200);

    const matchBob = await matchSkill(
      makeReq("http://localhost/api/skills/match?domain=充电规划域", { cookie: bobCookie }),
    );
    expect((await matchBob.json()).skill.content).toBe("# Bob 新版充电规划");

    // Alice on work/alice still sees original main skill
    const aliceSkills = await getSkills(
      makeReq("http://localhost/api/skills", { cookie: aliceCookie }),
    );
    expect((await aliceSkills.json()).skills.length).toBe(1);
    const matchAlice = await matchSkill(
      makeReq("http://localhost/api/skills/match?domain=充电规划域", { cookie: aliceCookie }),
    );
    expect((await matchAlice.json()).skill.content).toBe("# 初始充电");

    // Bob commits, submits upgrade request, creates MR
    const commitRes = await postCommit(
      makeReq("http://localhost/api/vcs/branch-commit", {
        method: "POST",
        cookie: bobCookie,
        body: { branchName: "work/bob", message: "更新充电规划 Skill" },
      }),
    );
    expect(commitRes.status).toBe(200);

    const upgRes = await postUpgradeReq(
      makeReq("http://localhost/api/governance/upgrade-requests", {
        method: "POST",
        cookie: bobCookie,
        body: { reason: "需要主干维护权限" },
      }),
    );
    expect(upgRes.status).toBe(200);
    const upgId = (await upgRes.json()).request.id as string;

    const mrRes = await postCreateMr(
      makeReq("http://localhost/api/vcs/merge-requests", {
        method: "POST",
        cookie: bobCookie,
        body: { sourceBranch: "work/bob", title: "合入新版充电规划" },
      }),
    );
    expect(mrRes.status).toBe(200);
    const mrId = (await mrRes.json()).mergeRequest.id as string;

    // Bob cannot merge before approval
    const deniedMerge = await postMergeMr(
      makeReq(`http://localhost/api/vcs/merge-requests/${mrId}/merge`, {
        method: "POST",
        cookie: bobCookie,
        body: {},
      }),
      { params: Promise.resolve({ id: mrId }) },
    );
    expect(deniedMerge.status).toBe(403);

    // Alice approves Bob, then Alice merges MR into main
    const approveRes = await patchUpgradeReq(
      makeReq(`http://localhost/api/governance/upgrade-requests/${upgId}`, {
        method: "PATCH",
        cookie: aliceCookie,
        body: { decision: "approved" },
      }),
      { params: Promise.resolve({ id: upgId }) },
    );
    expect(approveRes.status).toBe(200);

    // Open SSE stream for Bob before Alice merges
    const ac = new AbortController();
    const sseReq = new Request("http://localhost/api/events/stream", {
      headers: { cookie: bobCookie },
      signal: ac.signal,
    });
    const sseRes = await getEventStream(sseReq);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // connected

    const mergeRes = await postMergeMr(
      makeReq(`http://localhost/api/vcs/merge-requests/${mrId}/merge`, {
        method: "POST",
        cookie: aliceCookie,
        body: {},
      }),
      { params: Promise.resolve({ id: mrId }) },
    );
    expect(mergeRes.status).toBe(200);

    const ssePush = decoder.decode((await reader.read()).value);
    expect(ssePush).toContain("event: main_updated");
    ac.abort();

    // Charlie logs in after merge? No, Bob was logged in; let's check Bob's notifications & ack-live
    const notifRes = await getNotifications(
      makeReq("http://localhost/api/notifications", { cookie: bobCookie }),
    );
    const notifJson = await notifRes.json();
    expect(notifJson.unreadCount).toBe(1);

    const ackLiveRes = await postAckLive(
      makeReq("http://localhost/api/notifications/ack-live", {
        method: "POST",
        cookie: bobCookie,
        body: { seq: notifJson.latestSeq },
      }),
    );
    expect(ackLiveRes.status).toBe(200);

    // Session endpoint reports 0 pending offline popups + expiresAt + idleTimeoutSeconds (C3)
    const bobSessionRes = await getSession(
      makeReq("http://localhost/api/auth/session", { cookie: bobCookie }),
    );
    const bobSession = await bobSessionRes.json();
    expect(bobSession.pendingMainUpdates).toHaveLength(0);
    expect(typeof bobSession.session?.expiresAt).toBe("string");
    expect(typeof bobSession.idleTimeoutSeconds).toBe("number");

    // Malformed percent-encoded cookie returns 401 AUTH_REQUIRED instead of 500 (M2)
    const badCookieRes = await getSession(
      makeReq("http://localhost/api/auth/session", {
        cookie: `${SESSION_COOKIE_NAME}=%E0%A4%A`,
      }),
    );
    expect(badCookieRes.status).toBe(401);
    const badCookieJson = await badCookieRes.json();
    expect(badCookieJson.errorCode).toBe("AUTH_REQUIRED");

    // I1: ack-live rejects invalid seq (NaN / -1) with 400 VALIDATION_ERROR instead of 500
    const badSeqRes = await postAckLive(
      makeReq("http://localhost/api/notifications/ack-live", {
        method: "POST",
        cookie: bobCookie,
        body: { seq: -1 },
      }),
    );
    expect(badSeqRes.status).toBe(400);

    // M4: malformed percent-encoding on dynamic branch route returns 400 INVALID_BRANCH_NAME JSON
    const badBranchRes = await postDynamicCommit(
      makeReq("http://localhost/api/vcs/branches/%E0%A4%A/commit", {
        method: "POST",
        cookie: bobCookie,
        body: { message: "bad" },
      }),
      { params: Promise.resolve({ name: "%E0%A4%A" }) },
    );
    expect(badBranchRes.status).toBe(400);
    const badBranchJson = await badBranchRes.json();
    expect(badBranchJson.errorCode).toBe("INVALID_BRANCH_NAME");
  });
});
