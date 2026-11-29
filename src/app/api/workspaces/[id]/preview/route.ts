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

/**
 * Returns the sandbox host URL for a port that is ACTUALLY listening inside this user's own workspace.
 * Honest limitation: the E2B host name is an unguessable capability URL, not a signed/expiring proxy URL. It is only
 * ever returned to the authenticated owner, but anyone who obtains it can open it until the sandbox stops.
 * A signed expiring reverse proxy is the recommended follow-up (see docs/AI_WORKSPACE.md).
 */
export const POST = handle(async (req: NextRequest, c: Ctx) => {
  const b = await bodyOf(req);
  const port = validPort(b.port);
  const { sb } = await sandboxFor(await idOf(c), { action: 'preview', perMinute: () => 20 });
  if (!(await term.portIsListening(sb, port))) throw new HttpError(409, `Nothing is listening on port ${port}. Start the server first (bind to 0.0.0.0).`, 'port_not_listening');
  return json({ port, url: `https://${sb.host(port)}`, expiresAt: null });
});
