import 'server-only';
import { HttpError } from '@/lib/http';
import type { SandboxHandle } from './driver';
import { CHECKPOINT_EXCLUDES, WORKSPACE_ROOT, shQuote } from './paths';
import type { WorkspaceDeps, WorkspaceRow } from './types';

const TMP = '/tmp/ilm-checkpoint.tgz';

export const checkpointKey = (w: Pick<WorkspaceRow, 'user_id' | 'id'>, at: Date) => `workspaces/${w.user_id}/${w.id}/${at.toISOString().replace(/[:.]/g, '-')}.tar.gz`;

/** tar flags: keep dot-files and .git, skip only reproducible dependency/build directories, do NOT follow symlinks (stored as links). */
export function tarCreateCommand(): string {
  const ex = CHECKPOINT_EXCLUDES.map((d) => `--exclude=${shQuote(`./${d}`)} --exclude=${shQuote(`*/${d}`)}`).join(' ');
  return `tar -czf ${TMP} -C ${shQuote(WORKSPACE_ROOT)} ${ex} .`;
}
/** Restore refuses absolute names and '..' (GNU tar default) and never preserves foreign owners. */
export const tarRestoreCommand = () => `mkdir -p ${shQuote(WORKSPACE_ROOT)} && tar -xzf ${TMP} -C ${shQuote(WORKSPACE_ROOT)} --no-same-owner --no-same-permissions`;

/** Archives the workspace to durable storage. Enforces the per-workspace storage quota BEFORE uploading. */
export async function createCheckpoint(deps: WorkspaceDeps, w: WorkspaceRow, sb: SandboxHandle): Promise<{ key: string; bytes: number; at: string }> {
  if (!deps.archive) throw new HttpError(503, 'Durable workspace storage is not configured', 'storage_not_configured');
  const made = await sb.run(tarCreateCommand(), { cwd: '/tmp', timeoutMs: 120_000 });
  if (made.exitCode !== 0) throw new HttpError(502, 'Could not archive the workspace: ' + (made.stderr || made.stdout).slice(-300), 'checkpoint_failed');
  const bytes = await sb.readFile(TMP);
  await sb.run(`rm -f ${TMP}`, { cwd: '/tmp' }).catch(() => undefined);
  if (bytes.byteLength > deps.cfg.storageLimitBytes) throw new HttpError(413, 'The workspace is larger than your storage limit. Delete files or build output and try again.', 'workspace_storage_limit');
  const now = (deps.now ?? (() => new Date()))();
  const key = checkpointKey(w, now);
  await deps.archive.put(key, bytes);
  const at = now.toISOString();
  const { error } = await deps.db.from('workspaces').update({ archive_key: key, archive_bytes: bytes.byteLength, last_checkpoint_at: at, updated_at: at }).eq('id', w.id);
  if (error) throw error;
  // Only after the new pointer is durable do we drop the previous archive (a crash in between leaves one extra object, never zero).
  if (w.archive_key && w.archive_key !== key) await deps.archive.remove(w.archive_key).catch(() => undefined);
  return { key, bytes: bytes.byteLength, at };
}

export async function restoreCheckpoint(deps: WorkspaceDeps, w: WorkspaceRow, sb: SandboxHandle): Promise<boolean> {
  if (!w.archive_key || !deps.archive) return false;
  const bytes = await deps.archive.get(w.archive_key, w.archive_bytes);
  await sb.writeFile(TMP, bytes);
  const r = await sb.run(tarRestoreCommand(), { cwd: '/tmp', timeoutMs: 120_000 });
  await sb.run(`rm -f ${TMP}`, { cwd: '/tmp' }).catch(() => undefined);
  if (r.exitCode !== 0) throw new HttpError(502, 'Could not restore the workspace files: ' + (r.stderr || r.stdout).slice(-300), 'restore_failed');
  return true;
}
