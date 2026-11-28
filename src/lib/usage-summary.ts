export type UsageRow = {
  id: string; kind: string; model: string | null; provider: string | null;
  prompt_tokens: number | null; completion_tokens: number | null; cost_usd: number | null; cost_pkr: number | null;
  credits_used: number | null; plan_credits_used: number | null; wallet_credits_used: number | null;
  credit_multiplier: number | null; status: string; error: string | null; created_at: string;
};
export type Balances = { planBalance?: number | null; planReserved?: number | null; walletBalance?: number | null; walletReserved?: number | null; periodEnd?: string | null; planId?: string | null } | null;

const n = (v: unknown) => Number(v ?? 0) || 0;

/** Same maths as the /usage page, shared so the mobile app shows identical totals. */
export function summarizeUsage(rows: UsageRow[], balances: Balances, fallbackPlan: string) {
  const totals = rows.reduce((s, r) => ({
    credits: s.credits + n(r.credits_used), costUsd: s.costUsd + n(r.cost_usd), costPkr: s.costPkr + n(r.cost_pkr),
    tokens: s.tokens + n(r.prompt_tokens) + n(r.completion_tokens),
  }), { credits: 0, costUsd: 0, costPkr: 0, tokens: 0 });
  const plan = Math.max(0, n(balances?.planBalance) - n(balances?.planReserved));
  const wallet = Math.max(0, n(balances?.walletBalance) - n(balances?.walletReserved));
  return {
    totals: { ...totals, hasPkrSnapshot: rows.some((r) => r.cost_pkr !== null) },
    balances: { plan, wallet, total: plan + wallet, periodEnd: balances?.periodEnd ?? null, planId: balances?.planId ?? fallbackPlan },
    rows: rows.map((r) => ({
      id: r.id, kind: r.kind, model: r.model, provider: r.provider, tokens: n(r.prompt_tokens) + n(r.completion_tokens),
      costUsd: n(r.cost_usd), costPkr: r.cost_pkr === null ? null : n(r.cost_pkr), creditMultiplier: n(r.credit_multiplier) || 1,
      planCredits: n(r.plan_credits_used), walletCredits: n(r.wallet_credits_used), credits: n(r.credits_used),
      status: r.status, error: r.error, createdAt: r.created_at,
    })),
  };
}