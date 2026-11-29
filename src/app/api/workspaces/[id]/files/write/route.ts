import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { bodyOf, sandboxFor, workspaceContext } from '@/lib/workspace/service';
import * as files from '@/lib/workspace/files';
import * as term from '@/lib/workspace/terminal';
import { validPort, UPLOAD_LIMIT_BYTES } from '@/lib/workspace/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const idOf = async (c: Ctx) => z.object({ id: z.string().uuid() }).parse(await c.params).id;
const FILE_RATE = { action: 'files', perMinute: (cfg: { execPerMinute: number }) => cfg.execPerMinute * 6 };

export const POST = handle(async (req: NextRequest, c: Ctx) => {
  const b = await bodyOf(req);
  const { sb } = await sandboxFor(await idOf(c), FILE_RATE);
  return json(await files.writeText(sb, b.path, b.content, typeof b.version === 'string' ? b.version : undefined));
});
