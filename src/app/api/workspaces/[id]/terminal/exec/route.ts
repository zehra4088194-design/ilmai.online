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

export const maxDuration = 300;
const Body = z.object({ command: z.string().min(1).max(term.MAX_COMMAND_LENGTH), cwd: z.string().max(1024).optional(), background: z.boolean().optional(), timeout_seconds: z.number().int().min(1).max(term.MAX_EXEC_SECONDS).optional() });

/** Streams NDJSON ExecEvent lines. The exit event carries the real exit code from the sandbox. */
export const POST = handle(async (req: NextRequest, c: Ctx) => {
  const body = Body.parse(await bodyOf(req));
  const { sb } = await sandboxFor(await idOf(c), { action: 'exec', perMinute: (cfg) => cfg.execPerMinute });
  const enc = new TextEncoder();
  const ac = new AbortController();
  req.signal.addEventListener('abort', () => ac.abort());
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: term.ExecEvent) => { try { controller.enqueue(enc.encode(JSON.stringify(e) + '\n')); } catch { /* client went away */ } };
      try { await term.execStreaming(sb, { command: body.command, cwd: body.cwd, background: body.background, timeoutSeconds: body.timeout_seconds }, emit, ac.signal); }
      catch (e) { emit({ type: 'error', message: e instanceof HttpError ? e.message : 'The command could not be run.' }); }
      finally { try { controller.close(); } catch { /* closed */ } }
    },
    cancel() { ac.abort(); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
});
