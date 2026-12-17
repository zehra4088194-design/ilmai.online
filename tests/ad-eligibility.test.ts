import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  getUser: vi.fn(), online: vi.fn(), study: vi.fn(), rpc: vi.fn(),
  subscriptions: vi.fn(), payments: vi.fn(), owner: vi.fn(), recover: vi.fn(),
}));
vi.mock('@/lib/env', () => ({ env: { adminEmails: ['staff@example.test'] } }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: db.getUser } }), getBearerToken: () => 'verified-by-auth',
}));
vi.mock('@/lib/supabase/admin', () => {
  const profile = (maybeSingle: typeof db.study) => ({ select: () => ({ eq: () => ({ maybeSingle }) }) });
  const history = (read: typeof db.payments) => ({
    select: () => ({ eq: (key: string, id: string) => {
      db.owner(key, id);
      return { limit: () => ({ abortSignal: read }) };
    } }),
  });
  return {
    adminClient: () => ({ from: () => profile(db.online), schema: () => ({ rpc: db.rpc }), rpc: db.recover }),
    studyDb: () => ({ from: (name: string) => name === 'profiles' ? profile(db.study) : history(db.subscriptions) }),
    walletDb: () => ({ from: () => history(db.payments) }),
  };
});

import { GET } from '../src/app/api/me/route';
import { adDecision } from '../src/lib/ad-eligibility';

const id = '11111111-1111-4111-8111-111111111111';
const user = { id, email: 'me@example.test' };
const free = { id, subscription_tier: 'FREE', role: 'student', subscription_expires_at: null, sponsored_institution_name: null };
const wallet = { walletBalance: 40, walletReserved: 3, frozen: false, planId: null, periodStart: null, periodEnd: null, planBalance: 0, planReserved: 0 };
const payment = { user_id: id, status: 'paid', period_start: '2020-01-01', period_end: '2090-01-01' };
const sub = { user_id: id, tier: 'PRO', status: 'active', current_period_start: '2020-01-01', current_period_end: '2090-01-01' };
const off = { adEligible: false, adVerifiedAt: null };
const rows = (...data: unknown[]) => ({ data, count: data.length, error: null });
const me = async () => (await GET()).json();

beforeEach(() => {
  vi.resetAllMocks();
  db.getUser.mockResolvedValue({ data: { user }, error: null });
  db.online.mockResolvedValue({ data: { ...user, is_banned: false } });
  db.study.mockResolvedValue({ data: free });
  db.rpc.mockResolvedValue({ data: wallet });
  db.subscriptions.mockResolvedValue(rows());
  db.payments.mockResolvedValue(rows());
});

describe('GET /api/me verifies ads independently of the displayed plan', () => {
  it('allows verified Free, scopes all history and performs only the existing balance reads', async () => {
    const response = await GET();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toMatchObject({ id, plan: 'free', isAdmin: false, credits: 37, adEligible: true, adVerifiedAt: expect.any(Number) });
    expect(db.owner.mock.calls).toEqual([['user_id', id], ['user_id', id]]);
    expect(db.rpc.mock.calls).toEqual(Array(2).fill(['get_credit_balances', { p_user: id }]));
    expect(db.recover).not.toHaveBeenCalled();
  });
  it.each(['PRO', 'ELITE'])('preserves %s and suppresses ads', async tier => {
    db.study.mockResolvedValue({ data: { ...free, subscription_tier: tier } });
    expect(await me()).toMatchObject({ plan: tier.toLowerCase(), credits: 37, ...off });
    expect(db.subscriptions).not.toHaveBeenCalled();
  });
  it.each([null, { ...free, subscription_tier: null }, { ...free, subscription_tier: 'other' },
    { ...free, role: null }, { ...free, id: 'other' }, { ...free, subscription_expires_at: '2020-01-01' },
    { ...free, sponsored_institution_name: 'school' }])('denies incomplete or conflicting Study data %#', async data => {
    db.study.mockResolvedValue({ data });
    expect(await me()).toMatchObject({ plan: 'free', credits: 37, ...off });
  });
  it('excludes both role and allowlisted admins', async () => {
    db.study.mockResolvedValueOnce({ data: { ...free, role: 'admin' } });
    expect(await me()).toMatchObject({ isAdmin: true, ...off });
    db.getUser.mockResolvedValue({ data: { user: { ...user, email: 'staff@example.test' } } });
    expect(await me()).toMatchObject(off);
  });
  it('requires authentication and still rejects suspended accounts', async () => {
    db.getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await GET()).status).toBe(401);
    db.rpc.mockResolvedValue({ data: { ...wallet, frozen: true } });
    expect((await GET()).status).toBe(403);
    expect(db.payments).not.toHaveBeenCalled();
  });
  it('denies missing or active plan buckets even when credits have been spent', async () => {
    for (const data of [null, {}, { ...wallet, planId: 'pro' }, { ...wallet, planReserved: 2 }]) {
      db.rpc.mockResolvedValueOnce({ data });
      expect(await me()).toMatchObject(off);
    }
  });
  it('revokes a Free decision on cross-app restoration before the profile catches up', async () => {
    expect((await me()).adEligible).toBe(true);
    db.subscriptions.mockResolvedValueOnce(rows(sub));
    expect(await me()).toMatchObject(off);
    db.payments.mockResolvedValueOnce(rows(payment));
    expect(await me()).toMatchObject(off);
  });
  it('accepts closed history only with a valid past period', async () => {
    db.subscriptions.mockResolvedValue(rows({ ...sub, status: 'canceled', current_period_end: '2021-01-01' }));
    db.payments.mockResolvedValue(rows({ ...payment, period_end: '2021-01-01' }));
    expect((await me()).adEligible).toBe(true);
    for (const row of [{ ...sub, status: 'canceled' }, { ...sub, status: 'unknown' },
      { ...sub, current_period_end: '2021-01-01' }, { ...sub, status: 'expired', current_period_end: null }]) {
      db.subscriptions.mockResolvedValueOnce(rows(row));
      expect(await me()).toMatchObject(off);
    }
  });
  it('returns the account on timeout, malformed, incomplete or failed ad reads', async () => {
    db.subscriptions.mockRejectedValueOnce(new Error('timeout'));
    expect(await me()).toMatchObject({ ...off, credits: 37 });
    for (const result of [rows({ ...payment, status: 'pending' }), { ...rows(), error: {} },
      { data: null, count: 0 }, { ...rows(), count: 51 }, rows({ ...payment, user_id: 'other', status: 'failed' })]) {
      db.payments.mockResolvedValueOnce(result);
      expect(await me()).toMatchObject({ ...off, credits: 37 });
    }
    expect(adDecision(true, wallet, Date.now() - 10_001)).toEqual(off);
  });
  it('rejects a plan restored between auth and the balance read, preserving the new credits', async () => {
    db.rpc.mockResolvedValueOnce({ data: wallet })
      .mockResolvedValueOnce({ data: { ...wallet, planId: 'newly-restored', planBalance: 12 } });
    expect(await me()).toMatchObject({ ...off, credits: 49, plan: 'free' });
    db.rpc.mockResolvedValueOnce({ data: wallet }).mockResolvedValueOnce({ data: null });
    expect(await me()).toMatchObject({ ...off, credits: 0 });
  });
});
