import { adDecision, clearAdHistory } from '@/lib/ad-eligibility';
import { handle, json } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { getAvailableCreditSnapshot } from '@/lib/credits';
import { readCreditGauge } from '@/lib/credit-gauge.server';

export const dynamic = 'force-dynamic';
export const GET = handle(async () => {
  const startedAt = Date.now();
  const { user, profile, isAdmin, adCandidate } = await requireUserApi();
  const [{ credits, balances }, historyClear] = await Promise.all([
    getAvailableCreditSnapshot(profile.id),
    clearAdHistory(user.id, adCandidate && user.id === profile.id && !isAdmin && profile.plan === 'free', startedAt),
  ]);
  const creditGauge=await readCreditGauge(profile.id,credits,balances);
  return json({
    id: profile.id, email: profile.email, name: profile.full_name, plan: profile.plan,
    credits, creditGauge, isAdmin, preferredModel: profile.preferred_model,
    ...adDecision(historyClear, balances, startedAt),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
});
