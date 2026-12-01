import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { StoredProviderSecretRow } from "@/modules/workspace-sync/domain/models";
import type { ProviderId } from "@/types/studio";

interface RawWorkspaceRow {
  user_id: string;
  active_branch: string;
  revision: number;
  state_json: string;
  updated_at: string;
}

interface RawProviderSecretRow {
  user_id: string;
  provider_id: ProviderId;
  api_key_ciphertext: string | null;
  key_mask: string;
  base_url: string | null;
  custom_models_json: string;
  updated_at: string;
}

export class SqliteWorkspaceRepository {
  constructor(private readonly db: DatabaseSyncType) {}

  getUserActiveSessionId(userId: string): string | null {
    const row = this.db
      .prepare("SELECT active_session_id FROM users WHERE id = ?")
      .get(userId) as { active_session_id: string | null } | undefined;
    return row?.active_session_id ?? null;
  }

  getWorkspaceStateRow(userId: string): {
    userId: string;
    activeBranch: string;
    revision: number;
    stateJson: string;
    updatedAt: string;
  } | null {
    const row = this.db
      .prepare("SELECT * FROM user_workspace_states WHERE user_id = ?")
      .get(userId) as RawWorkspaceRow | undefined;
    if (!row) return null;
    return {
      userId: row.user_id,
      activeBranch: row.active_branch,
      revision: row.revision,
      stateJson: row.state_json,
      updatedAt: row.updated_at,
    };
  }

  insertWorkspaceStateIfMissing(params: {
    userId: string;
    activeBranch: string;
    stateJson: string;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_workspace_states (
          user_id, active_branch, revision, state_json, updated_at
        ) VALUES (?, ?, 1, ?, ?)`,
      )
      .run(params.userId, params.activeBranch, params.stateJson, params.updatedAt);
  }

  updateWorkspaceStateCas(params: {
    userId: string;
    expectedRevision: number;
    activeBranch: string;
    stateJson: string;
    updatedAt: string;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE user_workspace_states
         SET active_branch = ?, revision = revision + 1, state_json = ?, updated_at = ?
         WHERE user_id = ? AND revision = ?`,
      )
      .run(
        params.activeBranch,
        params.stateJson,
        params.updatedAt,
        params.userId,
        params.expectedRevision,
      );
    return Number(res.changes) > 0;
  }

  updateActiveBranchOnly(
    userId: string,
    branchName: string,
    stateJson: string,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE user_workspace_states
         SET active_branch = ?, revision = revision + 1, state_json = ?, updated_at = ?
         WHERE user_id = ?`,
      )
      .run(branchName, stateJson, updatedAt, userId);
  }

  listProviderSecrets(userId: string): StoredProviderSecretRow[] {
    const rows = this.db
      .prepare("SELECT * FROM user_provider_secrets WHERE user_id = ?")
      .all(userId) as unknown as RawProviderSecretRow[];
    return rows.map((r) => ({
      userId: r.user_id,
      providerId: r.provider_id,
      apiKeyCiphertext: r.api_key_ciphertext,
      keyMask: r.key_mask,
      baseUrl: r.base_url,
      customModels: JSON.parse(r.custom_models_json) as string[],
      updatedAt: r.updated_at,
    }));
  }

  getProviderSecret(
    userId: string,
    providerId: ProviderId,
  ): StoredProviderSecretRow | null {
    const row = this.db
      .prepare("SELECT * FROM user_provider_secrets WHERE user_id = ? AND provider_id = ?")
      .get(userId, providerId) as RawProviderSecretRow | undefined;
    if (!row) return null;
    return {
      userId: row.user_id,
      providerId: row.provider_id,
      apiKeyCiphertext: row.api_key_ciphertext,
      keyMask: row.key_mask,
      baseUrl: row.base_url,
      customModels: JSON.parse(row.custom_models_json) as string[],
      updatedAt: row.updated_at,
    };
  }

  upsertProviderSecret(row: StoredProviderSecretRow): void {
    this.db
      .prepare(
        `INSERT INTO user_provider_secrets (
          user_id, provider_id, api_key_ciphertext, key_mask, base_url,
          custom_models_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, provider_id) DO UPDATE SET
          api_key_ciphertext = excluded.api_key_ciphertext,
          key_mask = excluded.key_mask,
          base_url = excluded.base_url,
          custom_models_json = excluded.custom_models_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        row.userId,
        row.providerId,
        row.apiKeyCiphertext,
        row.keyMask,
        row.baseUrl,
        JSON.stringify(row.customModels),
        row.updatedAt,
      );
  }
}
