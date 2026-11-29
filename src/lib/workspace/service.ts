import 'server-only';
import type { NextRequest } from 'next/server';
import { requireUserApi } from '@/lib/auth';
import { requireFeature } from '@/lib/features';
import { getSettings } from '@/lib/settings';
import { HttpError } from '@/lib/http';
import { adminClient } from '@/lib/supabase/admin';
import { b2ArchiveStore } from './archive';
import { getWorkspaceConfig } from './config';
import { e2bDriver } from './driver';
import { connectRunning, enforceRate, getOwnedWorkspace } from './manager';
import type { WorkspaceDeps } from './types';

/** Common preamble for every workspace route: authenticate, gate by feature flag/plan, build server-side deps. */
export async function workspaceContext() {
  const auth = await requireUserApi();
  const settings = await getSettings();
  if (settings.maintenance_mode && !auth.isAdmin) throw new HttpError(503, 'Ilm AI is under maintenance. Please try again soon.', 'maintenance');
  await requireFeature('ai_workspace', auth.profile.plan, auth.isAdmin);
  const cfg = await getWorkspaceConfig();
  let driver;
  try { driver = e2bDriver(); } catch { throw new HttpError(503, 'The workspace service is not configured on this deployment.', 'workspace_not_configured'); }
  const archive = b2ArchiveStore(cfg.storageLimitBytes + 1_048_576);
  if (!archive) throw new HttpError(503, 'Private Backblaze B2 storage is required for persistent workspaces. Configure the B2 settings first.', 'workspace_archive_not_configured');
  const deps: WorkspaceDeps = { db: adminClient(), driver, cfg, archive };
  return { auth, deps, userId: auth.profile.id };
}

/** Owned workspace + live sandbox handle for operation routes. `rateKey` applies the per-user per-minute limit and writes an audit row. */
export async function sandboxFor(workspaceId: string, rateKey?: { action: string; perMinute: (c: WorkspaceDeps['cfg']) => number }) {
  const ctx = await workspaceContext();
  const workspace = await getOwnedWorkspace(ctx.deps, ctx.userId, workspaceId);
  if (rateKey) {
    await enforceRate(ctx.deps, ctx.userId, rateKey.action, rateKey.perMinute(ctx.deps.cfg));
    await ctx.deps.db.from('workspace_events').insert({ user_id: ctx.userId, workspace_id: workspace.id, action: rateKey.action, detail: {} });
  }
  const sb = await connectRunning(ctx.deps, workspace);
  return { ...ctx, workspace, sb };
}

export const bodyOf = async (req: NextRequest): Promise<Record<string, unknown>> => {
  const v = await req.json().catch(() => ({}));
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
};
