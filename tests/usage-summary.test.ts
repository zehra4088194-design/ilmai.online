import { describe, expect, it } from 'vitest';
import { summarizeUsage, type UsageRow } from '@/lib/usage-summary';

const row = (o: Partial<UsageRow>): UsageRow => ({ id: 'a', kind: 'chat', model: 'm', provider: 'p', prompt_tokens: 10, completion_tokens: 5, cost_usd: 0.01, cost_pkr: null, credits_used: 3, plan_credits_used: 2, wallet_credits_used: 1, credit_multiplier: 1.5, status: 'ok', error: null, created_at: '2026-11-01T00:00:00Z', ...o });

describe('summarizeUsage', () => {
  it('totals rows and splits plan/wallet balances net of reservations', () => {
    const s = summarizeUsage([row({}), row({ id: 'b', cost_pkr: 2.5, credits_used: 4 })], { planBalance: 100, planReserved: 10, walletBalance: 5, walletReserved: 9, planId: 'pro' }, 'free');
    expect(s.totals).toMatchObject({ credits: 7, tokens: 30, hasPkrSnapshot: true });
    expect(s.balances).toMatchObject({ plan: 90, wallet: 0, total: 90, planId: 'pro' });
    expect(s.rows[0]).toMatchObject({ tokens: 15, costPkr: null, creditMultiplier: 1.5 });
  });
  it('handles no data', () => {
    const s = summarizeUsage([], null, 'free');
    expect(s.totals.credits).toBe(0);
    expect(s.balances).toMatchObject({ total: 0, planId: 'free', periodEnd: null });
  });
});