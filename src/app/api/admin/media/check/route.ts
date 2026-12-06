import { requireAdminApi } from '@/lib/auth';
import { handle, HttpError, json } from '@/lib/http';
import { probeB2Storage } from '@/lib/storage/b2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Explicit admin action; never run a write probe on GET, health checks, or page load. */
export const POST = handle(async (req: Request) => {
  const { profile } = await requireAdminApi();
  if (req.headers.get('sec-fetch-site') === 'cross-site' || req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    throw new HttpError(400, 'Use the admin storage test from Ilm AI.');
  const result = await probeB2Storage(profile.id);
  return json(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
