import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, json } from '@/lib/http';
import { workspaceContext } from '@/lib/workspace/service';
import { ensureWorkspace, enforceRate, findWorkspace, toPublic, audit } from '@/lib/workspace/manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
type Ctx = { params: Promise<{ cid: string }> };
const Cid = z.object({ cid: z.string().uuid() });

/** Read-only lookup. Never creates a sandbox. */
export const GET = handle(async (_req: NextRequest, c: Ctx) => {
  const { deps, userId } = await workspaceContext();
  const { cid } = Cid.parse(await c.params);
  const w = await findWorkspace(deps, userId, cid);
  return json({ workspace: w ? toPublic(w, deps.cfg.storageLimitBytes) : null });
});

/** Idempotent create-or-resume. Safe to retry; duplicate requests never create a second sandbox. */
export const POST = handle(async (_req: NextRequest, c: Ctx) => {
  const { deps, userId } = await workspaceContext();
  const { cid } = Cid.parse(await c.params);
  await enforceRate(deps, userId, 'ensure', deps.cfg.ensurePerMinute);
  await audit(deps, userId, null, 'ensure', { conversationId: cid });
  const w = await ensureWorkspace(deps, userId, cid);
  return json({ workspace: toPublic(w, deps.cfg.storageLimitBytes) });
});
