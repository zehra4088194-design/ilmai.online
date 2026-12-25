import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(), getBearerToken: vi.fn(), adminClient: vi.fn(), studyDb: vi.fn(), getUser: vi.fn(),
  from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), rpc: vi.fn(), single: vi.fn(),
  walletRpc: vi.fn(), studyMaybeSingle: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient, getBearerToken: mocks.getBearerToken }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: mocks.adminClient, studyDb: mocks.studyDb }));
vi.mock('@/lib/env', () => ({ env: { adminEmails: [] } }));

import { getAuth } from '../src/lib/auth';

const user = { id: 'user-1', email: 'user@example.test', user_metadata: { role: 'admin', credits_balance: 999999 } };
// online.profiles row: only ilmai.online's own settings (no plan / role / credits any more)
const profile = { id: user.id, email: user.email, is_banned: false, pricing_dismissed_at: '2026-01-01', onboarding_source: 'existing' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getBearerToken.mockResolvedValue(null);
  mocks.createClient.mockResolvedValue({ auth: { getUser: mocks.getUser } });
  mocks.getUser.mockResolvedValue({ data: { user }, error: null });
  // online schema client (default): profiles + ensure_user_profile, and .schema('wallet').rpc for balances
  mocks.adminClient.mockReturnValue({ from: mocks.from, rpc: mocks.rpc, schema: vi.fn(() => ({ rpc: mocks.walletRpc })) });
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
  mocks.maybeSingle.mockResolvedValue({ data: profile, error: null });
  mocks.rpc.mockReturnValue({ single: mocks.single });
  mocks.single.mockResolvedValue({ data: { ...profile, onboarding_source: 'recovered' }, error: null });
  // ilmai.study account (public.profiles): tier + role
  mocks.studyDb.mockReturnValue({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.studyMaybeSingle }) }) }) });
  mocks.studyMaybeSingle.mockResolvedValue({ data: { subscription_tier: 'PRO', role: 'student' }, error: null });
  mocks.walletRpc.mockResolvedValue({ data: { walletBalance: 37, frozen: false }, error: null });
});

describe('server profile lookup (shared Supabase)', () => {
  it('combines online profile + study plan + wallet balance, ignoring user-controlled metadata', async () => {
    const result = await getAuth();
    expect(mocks.getUser).toHaveBeenCalledOnce();
    expect(result?.profile).toMatchObject({ ...profile, plan: 'pro', role: 'user', credits_balance: 37, is_banned: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(result?.isAdmin).toBe(false); // user_metadata.role = 'admin' is never trusted
  });

  it('maps unknown or missing tiers to free and study admins to admin', async () => {
    mocks.studyMaybeSingle.mockResolvedValue({ data: { subscription_tier: 'ELITE', role: 'admin' }, error: null });
    const elite = await getAuth();
    expect(elite?.profile.plan).toBe('elite');
    expect(elite?.isAdmin).toBe(true);
    mocks.studyMaybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await getAuth())?.profile.plan).toBe('free');
  });

  it.each([new Date(Date.now() - 1).toISOString(), 'invalid-date'])('denies expired or invalid dated grants (%s)', async (subscription_expires_at) => {
    mocks.studyMaybeSingle.mockResolvedValue({ data: { subscription_tier: 'ELITE', role: 'student', subscription_expires_at }, error: null });
    expect((await getAuth())?.profile.plan).toBe('free');
  });

  it.each([null, new Date(Date.now() + 86_400_000).toISOString()])('honors active or non-expiring grants (%s)', async (subscription_expires_at) => {
    mocks.studyMaybeSingle.mockResolvedValue({ data: { subscription_tier: 'ELITE', role: 'student', subscription_expires_at }, error: null });
    expect((await getAuth())?.profile.plan).toBe('elite');
  });

  it('treats a frozen wallet as a suspended account', async () => {
    mocks.walletRpc.mockResolvedValue({ data: { walletBalance: 5, frozen: true }, error: null });
    expect((await getAuth())?.profile.is_banned).toBe(true);
  });

  it('verifies native Bearer tokens with Supabase Auth', async () => {
    const token = 'header.payload.signature';
    mocks.getBearerToken.mockResolvedValue(token);
    const result = await getAuth();
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith(token);
    expect(result?.profile.id).toBe(user.id);
  });

  it('does not call the service client when signed out', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await getAuth()).toBeNull();
    expect(mocks.adminClient).not.toHaveBeenCalled();
  });

  it('fails closed on an auth error even if a user object is present', async () => {
    mocks.getUser.mockResolvedValue({ data: { user }, error: new Error('invalid') });
    expect(await getAuth()).toBeNull();
    expect(mocks.adminClient).not.toHaveBeenCalled();
  });

  it('creates the online profile on first visit using only the verified user ID', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    const result = await getAuth();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('ensure_user_profile', { p_user: user.id });
    expect(result?.profile.onboarding_source).toBe('recovered');
    expect(result?.profile.credits_balance).toBe(37);
  });

  it('does not interpret read failures as missing accounts', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: new Error('db down') });
    await expect(getAuth()).rejects.toMatchObject({ status: 503, code: 'profile_unavailable' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('surfaces recovery errors without a hard-coded insert fallback', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.single.mockResolvedValue({ data: null, error: new Error('RPC unavailable') });
    await expect(getAuth()).rejects.toMatchObject({ status: 503, code: 'profile_unavailable' });
    expect(mocks.from).toHaveBeenCalledOnce();
  });

  it('fails with 503 (never defaults to a paid plan) when the study account or wallet cannot be read', async () => {
    mocks.studyMaybeSingle.mockResolvedValue({ data: null, error: new Error('study down') });
    await expect(getAuth()).rejects.toMatchObject({ status: 503, code: 'profile_unavailable' });
    mocks.studyMaybeSingle.mockResolvedValue({ data: { subscription_tier: 'PRO', role: 'student' }, error: null });
    mocks.walletRpc.mockResolvedValue({ data: null, error: new Error('wallet down') });
    await expect(getAuth()).rejects.toMatchObject({ status: 503, code: 'profile_unavailable' });
  });
});
