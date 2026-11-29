import 'server-only';
import { randomUUID } from 'crypto';
import { HttpError } from '@/lib/http';
import type { SandboxHandle } from './driver';
import { createCheckpoint, restoreCheckpoint } from './checkpoint';
import { WORKSPACE_ROOT, shQuote } from './paths';
import type { PublicWorkspace, WorkspaceDeps, WorkspaceRow } from './types';

const ACTIVE = ['creating', 'running', 'paused', 'resuming', 'restoring'];
const LOCK_SECONDS = 150;
const iso = (d: Date) => d.toISOString();
const clock = (d: WorkspaceDeps) => (d.now ?? (() => new Date()))();

export const toPublic = (w: WorkspaceRow, limit: number): PublicWorkspace => ({
  id: w.id, conversationId: w.conversation_id, status: w.status, template: w.template ?? undefined, createdAt: w.created_at,
  lastActivityAt: w.last_activity_at, pausedAt: w.paused_at, expiresAt: w.expires_at, lastCheckpointAt: w.last_checkpoint_at, error: w.error,
  usage: { computeSeconds: Number(w.usage?.computeSeconds ?? 0), storageBytes: Number(w.archive_bytes ?? 0), limitStorageBytes: limit, creditsUsed: Number(w.usage?.creditsCharged ?? 0) },
});

export async function audit(deps: WorkspaceDeps, userId: string, workspaceId: string | null, action: string, detail: Record<string, unknown> = {}) {
  await deps.db.from('workspace_events').insert({ user_id: userId, workspace_id: workspaceId, action, detail }).then(() => undefined, () => undefined);
}

/** DB-backed per-user rate limit over the audit log (works across instances; no extra infrastructure). */
export async function enforceRate(deps: WorkspaceDeps, userId: string, action: string, perMinute: number) {
  const since = iso(new Date(clock(deps).getTime() - 60_000));
  const { count, error } = await deps.db.from('workspace_events').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('action', action).gte('created_at', since);
  if (error) throw error;
  if ((count ?? 0) >= perMinute) throw new HttpError(429, 'Too many workspace requests. Please wait a moment.', 'rate_limited');
}

async function loadByConversation(deps: WorkspaceDeps, userId: string, conversationId: string) {
  const { data, error } = await deps.db.from('workspaces').select('*').eq('user_id', userId).eq('conversation_id', conversationId).maybeSingle();
  if (error) throw error;
  return (data ?? null) as WorkspaceRow | null;
}

/** Ownership check. The client never supplies a sandbox id; the row id is resolved against the authenticated user every time. */
export async function getOwnedWorkspace(deps: WorkspaceDeps, userId: string, workspaceId: string): Promise<WorkspaceRow> {
  const { data, error } = await deps.db.from('workspaces').select('*').eq('id', workspaceId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data || (data as WorkspaceRow).status === 'deleted') throw new HttpError(404, 'Workspace not found', 'workspace_not_found');
  return data as WorkspaceRow;
}

export async function findWorkspace(deps: WorkspaceDeps, userId: string, conversationId: string) {
  const { data: conv } = await deps.db.from('conversations').select('id').eq('id', conversationId).eq('user_id', userId).maybeSingle();
  if (!conv) throw new HttpError(404, 'Conversation not found');
  return loadByConversation(deps, userId, conversationId);
}

async function setStatus(deps: WorkspaceDeps, id: string, patch: Record<string, unknown>) {
  const { data, error } = await deps.db.from('workspaces').update({ ...patch, updated_at: iso(clock(deps)) }).eq('id', id).select('*').single();
  if (error) throw error;
  return data as WorkspaceRow;
}

/** Adds the elapsed running time to usage so it can be settled idempotently. */
export function accrue(w: WorkspaceRow, now: Date) {
  const since = w.usage?.runningSince ? new Date(w.usage.runningSince).getTime() : null;
  const add = since ? Math.max(0, Math.round((now.getTime() - since) / 1000)) : 0;
  return { seconds: add, usage: { ...w.usage, runningSince: undefined, computeSeconds: Number(w.usage?.computeSeconds ?? 0) + add, unpaidComputeSeconds: Number(w.usage?.unpaidComputeSeconds ?? 0) + add } };
}

async function acquire(deps: WorkspaceDeps, w: WorkspaceRow, next: 'creating' | 'resuming' | 'restoring'): Promise<string | null> {
  const token = randomUUID();
  const now = clock(deps);
  const { data, error } = await deps.db.from('workspaces')
    .update({ status: next, lock_token: token, lock_until: iso(new Date(now.getTime() + LOCK_SECONDS * 1000)), error: null, updated_at: iso(now) })
    .eq('id', w.id).or(`lock_until.is.null,lock_until.lt.${iso(now)}`).select('id');
  if (error) throw error;
  return data && data.length === 1 ? token : null;
}

async function release(deps: WorkspaceDeps, id: string, patch: Record<string, unknown>) {
  return setStatus(deps, id, { ...patch, lock_token: null, lock_until: null });
}

const failureMessage = (e: unknown) => (e instanceof HttpError ? e.message : 'The Linux workspace could not start. Please try again.');

async function touch(deps: WorkspaceDeps, w: WorkspaceRow, sb: SandboxHandle) {
  const now = clock(deps);
  // Keep the sandbox alive for at least the idle window past this activity; E2B pauses it itself on timeout.
  await sb.setTimeout(deps.cfg.idleTimeoutSeconds * 1000 + 60_000).catch(() => undefined);
  await deps.db.from('workspaces').update({ last_activity_at: iso(now) }).eq('id', w.id);
}

/**
 * Idempotent create-or-resume for (user, conversation). Concurrency-safe: the (user_id, conversation_id) unique
 * constraint prevents duplicate rows and a compare-and-set lock lets exactly one request create the sandbox.
 * Callers that lose the race receive the in-progress row and poll status.
 */
export async function ensureWorkspace(deps: WorkspaceDeps, userId: string, conversationId: string): Promise<WorkspaceRow> {
  const { data: conv } = await deps.db.from('conversations').select('id').eq('id', conversationId).eq('user_id', userId).maybeSingle();
  if (!conv) throw new HttpError(404, 'Conversation not found');

  let w = await loadByConversation(deps, userId, conversationId);
  if (!w) {
    const { count } = await deps.db.from('workspaces').select('id', { count: 'exact', head: true }).eq('user_id', userId).in('status', ACTIVE);
    if ((count ?? 0) >= deps.cfg.maxActivePerUser) throw new HttpError(429, `You can keep ${deps.cfg.maxActivePerUser} active workspaces. Pause or delete one first.`, 'workspace_limit');
    await deps.db.from('workspaces').upsert({ user_id: userId, conversation_id: conversationId, template: deps.cfg.template }, { onConflict: 'user_id,conversation_id', ignoreDuplicates: true });
    w = await loadByConversation(deps, userId, conversationId);
    if (!w) throw new HttpError(500, 'Could not create the workspace record');
  }
  if (w.status === 'deleted') throw new HttpError(410, 'This workspace was deleted', 'workspace_deleted');

  const now = clock(deps);
  const lockActive = !!w.lock_until && new Date(w.lock_until) > now;
  if (lockActive) return w; // another request is creating/resuming it; caller polls

  // Lifetime cap: archive what we can, retire the old sandbox, and fall through to a fresh one.
  if (w.status === 'running' && w.expires_at && new Date(w.expires_at) <= now && w.e2b_sandbox_id) {
    await retire(deps, w, 'expired');
    w = (await loadByConversation(deps, userId, conversationId))!;
  }

  if (w.status === 'running' && w.e2b_sandbox_id) {
    try {
      const sb = await deps.driver.connect(w.e2b_sandbox_id, deps.cfg.idleTimeoutSeconds * 1000 + 60_000);
      await touch(deps, w, sb);
      return w;
    } catch {
      w = await setStatus(deps, w.id, { status: 'expired', usage: accrue(w, now).usage }); // sandbox is gone; rebuild below
    }
  }

  const next = w.status === 'paused' && w.e2b_sandbox_id ? 'resuming' : w.archive_key ? 'restoring' : 'creating';
  const token = await acquire(deps, w, next);
  if (!token) return (await loadByConversation(deps, userId, conversationId)) ?? w;

  try {
    let sb: SandboxHandle | null = null;
    let fresh = false;
    if (next === 'resuming' && w.e2b_sandbox_id) {
      try { sb = await deps.driver.connect(w.e2b_sandbox_id, deps.cfg.idleTimeoutSeconds * 1000 + 60_000); } catch { sb = null; }
    }
    if (!sb) {
      sb = await deps.driver.create({
        template: deps.cfg.template,
        timeoutMs: deps.cfg.idleTimeoutSeconds * 1000 + 60_000,
        // Only opaque ids: no emails, names or secrets are attached to the sandbox.
        metadata: { app: 'ilmai-workspace', workspace: w.id },
        allowInternet: deps.cfg.allowInternet,
      });
      fresh = true;
      const mk = await sb.run(`mkdir -p ${shQuote(WORKSPACE_ROOT)}`, { cwd: '/home/user', timeoutMs: 15_000 });
      if (mk.exitCode !== 0) throw new Error('Could not prepare the workspace directory');
    }
    let restored = false;
    if (fresh && w.archive_key) {
      await setStatus(deps, w.id, { status: 'restoring' });
      restored = await restoreCheckpoint(deps, w, sb);
    }
    const done = clock(deps);
    const out = await release(deps, w.id, {
      status: 'running', e2b_sandbox_id: sb.id, error: null, paused_at: null, last_activity_at: iso(done),
      ...(fresh ? { expires_at: iso(new Date(done.getTime() + deps.cfg.maxLifetimeSeconds * 1000)), template: deps.cfg.template } : {}),
      usage: { ...w.usage, runningSince: iso(done) },
    });
    await audit(deps, userId, w.id, fresh ? (restored ? 'restore' : 'create') : 'resume', { sandbox: sb.id });
    return out;
  } catch (e) {
    await audit(deps, userId, w.id, 'start_failed', { message: e instanceof Error ? e.message.slice(0, 300) : 'unknown' });
    return release(deps, w.id, { status: 'error', error: failureMessage(e) });
  }
}

/** Connects to the running sandbox of an owned workspace, or throws a 409 telling the client to call ensure first. */
export async function connectRunning(deps: WorkspaceDeps, w: WorkspaceRow): Promise<SandboxHandle> {
  if (w.status !== 'running' || !w.e2b_sandbox_id) throw new HttpError(409, 'The workspace is not running. Open it again to resume.', 'workspace_not_running');
  try {
    const sb = await deps.driver.connect(w.e2b_sandbox_id, deps.cfg.idleTimeoutSeconds * 1000 + 60_000);
    await touch(deps, w, sb);
    return sb;
  } catch {
    await setStatus(deps, w.id, { status: 'expired', usage: accrue(w, clock(deps)).usage });
    throw new HttpError(409, 'The workspace expired. Open it again to restore your files.', 'workspace_expired');
  }
}

/** Best-effort checkpoint, then stop (pause when possible) and record compute usage. */
export async function retire(deps: WorkspaceDeps, w: WorkspaceRow, to: 'paused' | 'expired' | 'deleted'): Promise<WorkspaceRow> {
  const now = clock(deps);
  let sb: SandboxHandle | null = null;
  if (w.e2b_sandbox_id) { try { sb = await deps.driver.connect(w.e2b_sandbox_id, 120_000); } catch { sb = null; } }
  let archived = false;
  if (sb && deps.archive && to !== 'deleted') { try { await createCheckpoint(deps, w, sb); archived = true; } catch (e) { await audit(deps, w.user_id, w.id, 'checkpoint_failed', { message: e instanceof Error ? e.message.slice(0, 200) : 'unknown' }); } }
  let status: WorkspaceRow['status'] = to;
  if (sb) {
    if (to === 'paused') { try { await sb.pause(); } catch { status = archived ? 'expired' : 'paused'; await sb.kill().catch(() => undefined); } }
    else await sb.kill().catch(() => undefined);
  }
  const { usage } = accrue(w, now);
  const out = await setStatus(deps, w.id, { status, paused_at: status === 'paused' ? iso(now) : w.paused_at, usage, ...(status === 'expired' || status === 'deleted' ? { e2b_sandbox_id: null } : {}) });
  await audit(deps, w.user_id, w.id, 'retire', { to: status, archived });
  return out;
}
