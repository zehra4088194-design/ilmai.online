import { adDecision } from '@/lib/ad-eligibility';
import { handle, json } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { getAvailableCredits } from '@/lib/credits';

export const dynamic = 'force-dynamic';
export const GET = handle(async () => {
  const startedAt = Date.now();
  const { user, profile, isAdmin, adCandidate } = await requireUserApi();
  const [credits, ads] = await Promise.all([
    getAvailableCredits(profile.id),
    adDecision(user.id, adCandidate && user.id === profile.id && !isAdmin && profile.plan === 'free', startedAt),
  ]);
  return json({
    id: profile.id, email: profile.email, name: profile.full_name, plan: profile.plan,
    credits, isAdmin, preferredModel: profile.preferred_model,
    ...ads,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
});
