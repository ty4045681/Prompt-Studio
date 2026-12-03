import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import {
  DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS,
  SESSION_SWEEP_INTERVAL_MS,
} from "@/lib/constants";
import { SqliteExperimentRepository } from "@/lib/server/experiment-repository";
import { GovernanceService } from "@/modules/governance/application/governance-service";
import { SqliteGovernanceRepository } from "@/modules/governance/infrastructure/sqlite-governance-repository";
import {
  IdentityService,
  parseInitialMainMaintainers,
  type LoginProvisionContext,
} from "@/modules/identity-session/application/identity-service";
import { SqliteSessionStore } from "@/modules/identity-session/infrastructure/sqlite-session-store";
import { NotificationService } from "@/modules/realtime-notification/application/notification-service";
import { SqliteNotificationRepository } from "@/modules/realtime-notification/infrastructure/sqlite-notification-repository";
import { SseHub } from "@/modules/realtime-notification/infrastructure/sse-hub";
import { VcsService } from "@/modules/version-control/application/vcs-service";
import { SqliteVcsRepository } from "@/modules/version-control/infrastructure/sqlite-vcs-repository";
import { WorkspaceService } from "@/modules/workspace-sync/application/workspace-service";
import { SqliteWorkspaceRepository } from "@/modules/workspace-sync/infrastructure/sqlite-workspace-repository";
import { AppError } from "@/shared/errors";
import { InMemoryEventBus, type EventBus } from "@/shared/event-bus";
import {
  Aes256GcmCipher,
  maskApiKey,
  resolveAppSecretKey,
  type SecretCipher,
} from "@/shared/secret-cipher";
import {
  SqliteDatabaseManager,
  openSqliteDatabase,
  runMigrations,
} from "@/shared/sqlite-db";

export interface AppContainer {
  db: DatabaseSyncType;
  uow: SqliteDatabaseManager;
  eventBus: EventBus;
  cipher: SecretCipher;
  identity: IdentityService;
  vcs: VcsService;
  governance: GovernanceService;
  notifications: NotificationService;
  sseHub: SseHub;
  workspace: WorkspaceService;
  experiments: SqliteExperimentRepository;
  provisionUserInTx: (ctx: LoginProvisionContext) => void;
  ensureReady: () => Promise<void>;
  close: () => void;
}

export interface CreateAppContainerOptions {
  dbPath?: string;
  defaultSkillsDir?: string;
  appSecretKey?: string;
  secretFilePath?: string;
  initialMainMaintainers?: string[];
  idleTimeoutSeconds?: number;
  syncMainSkillsToDisk?: boolean;
  enableIdleSweepTimer?: boolean;
  autoNormalizeMain?: boolean;
}

function createSafeSecretCipher(options?: CreateAppContainerOptions): SecretCipher {
  try {
    const key =
      options?.appSecretKey ??
      resolveAppSecretKey({
        env: process.env,
        secretFilePath: options?.secretFilePath,
      });
    return new Aes256GcmCipher(key);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "未配置 APP_SECRET_KEY";
    return {
      encrypt() {
        throw new AppError("CIPHER_UNAVAILABLE", msg, 500);
      },
      decrypt() {
        throw new AppError("CIPHER_UNAVAILABLE", msg, 500);
      },
      mask: maskApiKey,
    };
  }
}

export function createAppContainer(options?: CreateAppContainerOptions): AppContainer {
  const dbPath =
    options?.dbPath ??
    (process.env.STUDIO_DB_PATH?.trim() ||
      path.join(process.cwd(), "data", "studio.db"));
  const db = openSqliteDatabase(dbPath);
  runMigrations(db);

  const uow = new SqliteDatabaseManager(db);
  const eventBus = new InMemoryEventBus();
  const cipher = createSafeSecretCipher(options);

  const idleTimeoutSeconds =
    options?.idleTimeoutSeconds ??
    (Number(process.env.SESSION_IDLE_TIMEOUT_SECONDS) ||
      DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS);

  const initialMainMaintainers =
    options?.initialMainMaintainers ??
    parseInitialMainMaintainers(process.env.INITIAL_MAIN_MAINTAINERS);

  const syncMainSkillsToDisk =
    options?.syncMainSkillsToDisk ??
    process.env.SYNC_MAIN_SKILLS_TO_DISK === "true";

  const sessionStore = new SqliteSessionStore(db);
  const identity = new IdentityService(sessionStore, uow, eventBus, {
    initialMainMaintainers,
    idleTimeoutSeconds,
  });

  const vcsRepo = new SqliteVcsRepository(db);
  const vcs = new VcsService(vcsRepo, uow, eventBus, {
    defaultSkillsDir: options?.defaultSkillsDir,
    syncMainSkillsToDisk,
  });
  vcs.ensureMainInitialized();

  const govRepo = new SqliteGovernanceRepository(db);
  const governance = new GovernanceService(govRepo, uow, eventBus);

  const notifyRepo = new SqliteNotificationRepository(db);
  const notifications = new NotificationService(notifyRepo, uow);

  const sseHub = new SseHub(notifications, eventBus);
  sseHub.attachEventBus();

  const workspaceRepo = new SqliteWorkspaceRepository(db);
  const workspace = new WorkspaceService(workspaceRepo, vcs, uow, cipher);

  const experiments = new SqliteExperimentRepository(db, uow);

  const provisionUserInTx = ({ user, nowIso }: LoginProvisionContext) => {
    const existingWs = workspaceRepo.getWorkspaceStateRow(user.id);
    if (!existingWs) {
      const starter = vcs.ensurePersonalStarterBranchInTx({
        id: user.id,
        usernameKey: user.usernameKey,
        displayName: user.displayName,
      });
      workspace.ensureWorkspaceStateInTx({
        userId: user.id,
        starterBranchName: starter.name,
        nowIso,
      });
    }
    notifications.ensureNewUserCursorInTx(user.id, nowIso);
  };

  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  if (options?.enableIdleSweepTimer !== false) {
    sweepTimer = setInterval(() => {
      try {
        identity.sweepExpiredSessions();
      } catch (err) {
        console.error("[IdleSweep] Failed sweeping expired sessions:", err);
      }
    }, SESSION_SWEEP_INTERVAL_MS);
    if (typeof sweepTimer.unref === "function") {
      sweepTimer.unref();
    }
  }

  let readyPromise: Promise<void> | null = null;
  const ensureReady = async (): Promise<void> => {
    if (!options?.autoNormalizeMain) {
      return;
    }
    if (!readyPromise) {
      readyPromise = vcs
        .ensureMainNormalized()
        .then(() => undefined)
        .catch((err) => {
          readyPromise = null;
          throw err;
        });
    }
    return readyPromise;
  };

  return {
    db,
    uow,
    eventBus,
    cipher,
    identity,
    vcs,
    governance,
    notifications,
    sseHub,
    workspace,
    experiments,
    provisionUserInTx,
    ensureReady,
    close: () => {
      if (sweepTimer) {
        clearInterval(sweepTimer);
        sweepTimer = null;
      }
      sseHub.closeAll();
      db.close();
    },
  };
}

const globalForContainer = globalThis as typeof globalThis & {
  __carRecAppContainer?: AppContainer | null;
  __carRecTestAppContainer?: AppContainer | null;
};

export function setAppContainerForTesting(container: AppContainer | null): void {
  globalForContainer.__carRecTestAppContainer = container;
}

export function getAppContainer(): AppContainer {
  if (globalForContainer.__carRecTestAppContainer) {
    return globalForContainer.__carRecTestAppContainer;
  }
  if (!globalForContainer.__carRecAppContainer) {
    globalForContainer.__carRecAppContainer = createAppContainer({
      autoNormalizeMain: true,
    });
    void globalForContainer.__carRecAppContainer.ensureReady().catch((err) => {
      console.error("[AppContainer] Failed initial main normalization:", err);
    });
  }
  return globalForContainer.__carRecAppContainer;
}
