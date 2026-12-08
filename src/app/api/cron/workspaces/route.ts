import type { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { adminClient } from '@/lib/supabase/admin';
import { isAdminProfile } from '@/lib/auth';
import { b2ArchiveStore } from '@/lib/workspace/archive';
import { getWorkspaceConfig } from '@/lib/workspace/config';
import { e2bDriver } from '@/lib/workspace/driver';
import { retire, audit } from '@/lib/workspace/manager';
import { settleCompute } from '@/lib/workspace/billing';
import type { WorkspaceRow } from '@/lib/workspace/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Run every ~5 minutes: curl -H "Authorization: Bearer $CRON_SECRET" https://YOUR_DOMAIN/api/cron/workspaces */
export async function GET(req: NextRequest) {
  if (!env.cronSecret || req.headers.get('authorization') !== `Bearer ${env.cronSecret}`) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const cfg = await getWorkspaceConfig();
  const db = adminClient();
  const archive = b2ArchiveStore(cfg.storageLimitBytes + 1_048_576);
  if (!archive) return Response.json({ error: 'Private B2 storage is required for workspace retention.' }, { status: 503 });
  const deps = { db, driver: e2bDriver(), cfg, archive };
  const now = Date.now();
  const result = { paused: 0, expired: 0, purged: 0, failed: 0 };
  const isAdminFor = async (userId: string) => {
    const [own, study] = await Promise.all([
      db.from('profiles').select('email').eq('id', userId).maybeSingle(),
      db.schema('public').from('profiles').select('role').eq('id', userId).maybeSingle(),
    ]);
    return !!own.data && isAdminProfile({ email: (own.data as { email: string | null }).email, role: study.data?.role === 'admin' ? 'admin' : 'user' });
  };

  // 1) Idle running workspaces -> checkpoint + pause.
  const idleBefore = new Date(now - cfg.idleTimeoutSeconds * 1000).toISOString();
  const { data: idle } = await db.from('workspaces').select('*').eq('status', 'running').lt('last_activity_at', idleBefore).limit(25);
  for (const w of (idle ?? []) as WorkspaceRow[]) {
    try { const out = await retire(deps, w, 'paused'); await settleCompute(deps, out, await isAdminFor(w.user_id)); result.paused++; } catch { result.failed++; }
  }
  // 2) Lifetime exceeded -> retire (keeps the archive so the next open restores files).
  const { data: old } = await db.from('workspaces').select('*').in('status', ['running', 'paused']).lt('expires_at', new Date(now).toISOString()).limit(25);
  for (const w of (old ?? []) as WorkspaceRow[]) {
    try { const out = await retire(deps, w, 'expired'); await settleCompute(deps, out, await isAdminFor(w.user_id)); result.expired++; } catch { result.failed++; }
  }
  // 3) Conversations deleted longer ago than the retention window -> remove sandbox + archive.
  await db.from('workspaces').update({ conversation_deleted_at: new Date(now).toISOString() }).is('conversation_id', null).is('conversation_deleted_at', null).neq('status', 'deleted');
  const purgeBefore = new Date(now - cfg.retentionDaysAfterDelete * 86_400_000).toISOString();
  const { data: gone } = await db.from('workspaces').select('*').is('conversation_id', null).lt('conversation_deleted_at', purgeBefore).neq('status', 'deleted').limit(25);
  for (const w of (gone ?? []) as WorkspaceRow[]) {
    try {
      const out = await retire(deps, w, 'deleted');
      await settleCompute(deps, out, await isAdminFor(w.user_id));
      if (w.archive_key && deps.archive) await deps.archive.remove(w.archive_key).catch(() => undefined);
      await db.from('workspaces').update({ archive_key: null, archive_bytes: 0 }).eq('id', w.id);
      await audit(deps, w.user_id, w.id, 'retention_purge');
      result.purged++;
    } catch { result.failed++; }
  }
  return Response.json(result);
}
