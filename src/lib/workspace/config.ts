import 'server-only';
import { getFeatureFlags } from '@/lib/features';

/** Admin-controlled limits. Stored in feature_flags.config for key 'ai_workspace'. No prices are hard-coded: credits_per_compute_minute defaults to 0 (tracked, not charged). */
export type WorkspaceConfig = {
  maxActivePerUser: number; idleTimeoutSeconds: number; maxLifetimeSeconds: number; storageLimitBytes: number;
  execPerMinute: number; ensurePerMinute: number; maxToolIterations: number; retentionDaysAfterDelete: number;
  creditsPerComputeMinute: number; allowInternet: boolean; template: string;
};

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : d;
};

export function parseWorkspaceConfig(raw: Record<string, unknown> | undefined, env: Record<string, string | undefined> = process.env): WorkspaceConfig {
  const c = raw ?? {};
  return {
    maxActivePerUser: num(c.max_active_per_user, 2, 1, 20),
    idleTimeoutSeconds: num(c.idle_timeout_seconds, 900, 60, 86_400),
    maxLifetimeSeconds: num(c.max_lifetime_seconds, 86_400, 300, 7 * 86_400),
    storageLimitBytes: num(c.storage_limit_bytes, 524_288_000, 1_048_576, 10_737_418_240),
    execPerMinute: num(c.exec_per_minute, 30, 1, 600),
    ensurePerMinute: num(c.ensure_per_minute, 10, 1, 120),
    maxToolIterations: num(c.max_tool_iterations, 12, 1, 40),
    retentionDaysAfterDelete: num(c.retention_days_after_delete, 7, 0, 365),
    creditsPerComputeMinute: num(c.credits_per_compute_minute, 0, 0, 1_000_000),
    allowInternet: c.allow_internet === true,
    template: env.E2B_WORKSPACE_TEMPLATE?.trim() || 'ilmai-workspace-ubuntu24',
  };
}

export async function getWorkspaceConfig(): Promise<WorkspaceConfig> {
  const flag = (await getFeatureFlags()).find((f: { key: string }) => f.key === 'ai_workspace');
  return parseWorkspaceConfig(flag?.config);
}
