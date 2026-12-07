import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth';
import { adminClient } from '@/lib/supabase/admin';
import { handle, HttpError, json } from '@/lib/http';
import { applyPricePreview, createPlayPricingClient, getPlayAccessToken, getPricePreview, playTarget, type CentralPrice } from '@/lib/google-play-pricing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), planId: z.enum(['pro','elite']) }).strict(),
  z.object({ action: z.literal('apply'), planId: z.enum(['pro','elite']), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);

export const POST = handle(async (req: Request) => {
  await requireAdminApi();
  const body = Body.parse(await req.json());
  const { data, error } = await adminClient().from('billing_plans').select('id,price_amount,currency,period_days,active,updated_at').eq('id',body.planId).single();
  if (error || !data) throw new HttpError(404, 'Saved billing plan not found');
  const plan = data as CentralPrice;
  const target = playTarget(body.planId);
  const client = createPlayPricingClient(await getPlayAccessToken());
  const headers = { 'Cache-Control': 'no-store' };
  if (body.action === 'apply') return json(await applyPricePreview(plan, target, client, body.fingerprint), { headers });
  const { basePlans: _privateProviderPayload, ...preview } = await getPricePreview(plan, target, client);
  return json(preview, { headers });
});
