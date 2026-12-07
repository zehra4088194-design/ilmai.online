import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../src/app/api/webhooks/revenuecat/sandbox/route';

const secret = 'sandbox-test-only-long-secret-1234567890';
const event = { id: 'evt_test', type: 'INITIAL_PURCHASE', store: 'TEST_STORE', environment: 'SANDBOX', app_id: 'app_test', product_id: 'ilmai_pro_monthly', entitlement_ids: ['pro'] };
const req = (value: unknown, auth = 'Bearer ' + secret) => new Request('https://ilmai.online/api/webhooks/revenuecat/sandbox', {
  method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(value),
});
const wrap = (patch: Record<string, unknown> = {}) => ({ api_version: '1.0', event: { ...event, ...patch } });

beforeEach(() => { vi.stubEnv('REVENUECAT_SANDBOX_WEBHOOK_SECRET', secret); vi.stubEnv('REVENUECAT_TEST_APP_ID', 'app_test'); });
afterEach(() => vi.unstubAllEnvs());

describe('isolated RevenueCat sandbox receiver', () => {
  it('rejects an unconfigured or incorrectly authenticated request', async () => {
    expect((await POST(req(wrap(), 'Bearer wrong'))).status).toBe(401);
    vi.stubEnv('REVENUECAT_SANDBOX_WEBHOOK_SECRET', '');
    expect((await POST(req(wrap()))).status).toBe(503);
  });
  it('accepts dashboard TEST events without any settlement', async () => {
    const res = await POST(req(wrap({ type: 'TEST', environment: 'PRODUCTION', app_id: 'example' })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, sandboxOnly: true, settled: false, result: 'dashboard_test' });
  });
  it.each(['INITIAL_PURCHASE', 'RENEWAL', 'CANCELLATION', 'EXPIRATION'])('accepts matching test %s without granting real credits', async (type) => {
    const res = await POST(req(wrap({ type })));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ plan: 'pro', eventType: type, settled: false });
  });
  it('is harmless on duplicate requests and handles Elite', async () => {
    const data = wrap({ product_id: 'ilmai_elite_monthly', entitlement_ids: ['elite'] });
    const a = await (await POST(req(data))).json();
    const b = await (await POST(req(data))).json();
    expect(a).toEqual(b);
    expect(a).toMatchObject({ plan: 'elite', settled: false });
  });
  it('rejects production, wrong app and a missing expected entitlement', async () => {
    expect((await POST(req(wrap({ environment: 'PRODUCTION' })))).status).toBe(403);
    expect((await POST(req(wrap({ app_id: 'other' })))).status).toBe(403);
    expect((await POST(req(wrap({ entitlement_ids: ['elite'] })))).status).toBe(422);
  });
  it('ignores old demo products and unknown event types', async () => {
    expect(await (await POST(req(wrap({ product_id: 'monthly' })))).json()).toMatchObject({ result: 'ignored', settled: false });
    expect(await (await POST(req(wrap({ type: 'UNKNOWN' })))).json()).toMatchObject({ result: 'ignored', settled: false });
  });
  it('rejects malformed and oversized bodies', async () => {
    expect((await POST(req({ event: {} }))).status).toBe(400);
    expect((await POST(req({ payload: 'x'.repeat(262145) }))).status).toBe(413);
  });
});
