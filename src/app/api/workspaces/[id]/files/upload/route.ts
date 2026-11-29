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
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (!Number.isFinite(declared) || declared <= 0 || declared > UPLOAD_LIMIT_BYTES) throw new HttpError(413, 'File is empty or too large', 'file_too_large');
  const { sb } = await sandboxFor(await idOf(c), FILE_RATE);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength > UPLOAD_LIMIT_BYTES) throw new HttpError(413, 'File is too large', 'file_too_large');
  await files.writeBytes(sb, req.nextUrl.searchParams.get('path'), bytes);
  return json({ ok: true });
});
