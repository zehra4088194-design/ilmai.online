import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '@/lib/http';

const Event = z.object({
  api_version: z.string().min(1).max(16),
  event: z.object({
    id: z.string().min(1).max(250),
    type: z.string().min(1).max(100),
    environment: z.string().nullable().optional(),
    store: z.string().nullable().optional(),
    app_id: z.string().nullable().optional(),
    product_id: z.string().nullable().optional(),
    entitlement_ids: z.array(z.string()).nullable().optional(),
  }),
});
const products: Record<string, 'pro' | 'elite'> = {
  ilmai_pro_monthly: 'pro',
  ilmai_elite_monthly: 'elite',
};
const lifecycle = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'CANCELLATION', 'UNCANCELLATION', 'EXPIRATION', 'BILLING_ISSUE', 'PRODUCT_CHANGE', 'SUBSCRIPTION_PAUSED', 'SUBSCRIPTION_EXTENDED', 'REFUND_REVERSED']);

export function verifySandboxAuthorization(actual: string | null, secret: string | undefined) {
  if (!secret || secret.length < 32) throw new HttpError(503, 'Sandbox webhook is not configured', 'revenuecat_sandbox_unconfigured');
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!actual || !timingSafeEqual(digest(actual), digest('Bearer ' + secret))) {
    throw new HttpError(401, 'Invalid RevenueCat webhook authorization', 'revenuecat_unauthorized');
  }
}

export async function readLimitedWebhookBody(req: Request, limit = 262144): Promise<unknown> {
  const length = req.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > limit)) throw new HttpError(413, 'Webhook body too large');
  if (!req.body) throw new HttpError(400, 'Missing webhook body');
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let raw = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) { await reader.cancel(); throw new HttpError(413, 'Webhook body too large'); }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    raw += decoder.decode();
    try { return JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid webhook JSON'); }
  } finally { reader.releaseLock(); }
}

/** Test-only endpoint. No database writes, subscriptions, email, or credit effects, even on replay. */
export function inspectSandboxEvent(input: unknown, expectedAppId?: string) {
  const { event } = Event.parse(input);
  if (event.type === 'TEST') return { received: true, sandboxOnly: true, settled: false, result: 'dashboard_test' as const };
  if (event.environment !== 'SANDBOX' || !['TEST_STORE', 'PLAY_STORE'].includes(event.store ?? '')) {
    throw new HttpError(403, 'Only sandbox Test Store or Play Store events are accepted', 'revenuecat_sandbox_only');
  }
  if (expectedAppId && event.app_id !== expectedAppId) throw new HttpError(403, 'Unexpected RevenueCat app');
  const product = event.product_id ?? '';
  const plan = Object.prototype.hasOwnProperty.call(products, product) ? products[product] : undefined;
  if (!plan || !lifecycle.has(event.type)) {
    return { received: true, sandboxOnly: true, settled: false, result: 'ignored' as const };
  }
  if (['INITIAL_PURCHASE', 'RENEWAL'].includes(event.type) && !event.entitlement_ids?.includes(plan)) {
    throw new HttpError(422, 'The test product is not linked to its expected entitlement', 'revenuecat_entitlement_mismatch');
  }
  return { received: true, sandboxOnly: true, settled: false, result: 'catalog_match' as const, plan, eventType: event.type };
}
