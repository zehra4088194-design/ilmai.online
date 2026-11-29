import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { bodyOf, sandboxFor, workspaceContext } from '@/lib/workspace/service';
import * as files from '@/lib/workspace/files';
import * as term from '@/lib/workspace/terminal';
import { toPublic, enforceRate, findWorkspace, ensureWorkspace, getOwnedWorkspace, retire, audit } from '@/lib/workspace/manager';
import { createCheckpoint } from '@/lib/workspace/checkpoint';
import { settleCompute } from '@/lib/workspace/billing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const Id = z.object({ id: z.string().uuid() });
const idOf = async (c: Ctx) => Id.parse(await c.params).id;

export const GET = handle(async (_req: NextRequest, c: Ctx) => {
  const { deps, userId } = await workspaceContext();
  return json({ workspace: toPublic(await getOwnedWorkspace(deps, userId, await idOf(c)), deps.cfg.storageLimitBytes) });
});

/** Deleting a workspace stops the sandbox and removes the archive immediately (the conversation-delete path uses the retention window instead). */
export const DELETE = handle(async (_req: NextRequest, c: Ctx) => {
  const { deps, userId, auth } = await workspaceContext();
  const w = await getOwnedWorkspace(deps, userId, await idOf(c));
  const out = await retire(deps, w, 'deleted');
  await settleCompute(deps, out, auth.isAdmin);
  if (w.archive_key && deps.archive) await deps.archive.remove(w.archive_key).catch(() => undefined);
  await deps.db.from('workspaces').update({ archive_key: null, archive_bytes: 0 }).eq('id', w.id);
  await audit(deps, userId, w.id, 'delete');
  return json({ ok: true });
});
