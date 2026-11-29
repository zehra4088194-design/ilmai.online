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

export const maxDuration = 180;
export const POST = handle(async (_req: NextRequest, c: Ctx) => {
  const { deps, userId, workspace, sb } = await sandboxFor(await idOf(c), { action: 'checkpoint', perMinute: () => 6 });
  await createCheckpoint(deps, workspace, sb);
  return json({ workspace: toPublic(await getOwnedWorkspace(deps, userId, workspace.id), deps.cfg.storageLimitBytes) });
});
