import 'server-only';
import { studyDb, walletDb } from '@/lib/supabase/admin';

const MAX_AGE_MS = 10_000;
const MAX_ROWS = 50;
const roles = new Set(['student', 'teacher', 'parent', 'principal']);

type StudyProfile = {
  id: string; subscription_tier: string; role: string;
  subscription_expires_at: string | null; sponsored_institution_name: string | null;
};
type Wallet = {
  frozen?: boolean; planId?: string | null; periodStart?: string | null; periodEnd?: string | null;
  planBalance?: number; planReserved?: number;
};

// Never infer permission from the compatibility plan used to render the account.
export function explicitFree(id: string, study: StudyProfile | null, wallet: Wallet | null) {
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) &&
    study?.id === id && study.subscription_tier === 'FREE' && roles.has(study.role) &&
    study.subscription_expires_at === null && study.sponsored_institution_name === null && noPlan(wallet);
}

function noPlan(wallet: Wallet | null) {
  return wallet?.frozen === false && wallet.planId === null &&
    wallet.periodStart === null && wallet.periodEnd === null &&
    wallet.planBalance === 0 && wallet.planReserved === 0;
}

function ended(start: unknown, end: unknown, now: number) {
  if (typeof start !== 'string' || typeof end !== 'string') return false;
  const until = Date.parse(end);
  return Date.parse(start) < until && until <= now;
}

// A restored plan may precede the Study profile update. Require complete,
// owner-scoped evidence from both ledgers, even for a zero-credit plan.
export async function clearAdHistory(id: string, candidate: boolean, startedAt: number) {
  if (!candidate) return false;
  try {
    const signal = AbortSignal.timeout(1500);
    const [subscriptions, payments] = await Promise.all([
      studyDb().from('subscriptions')
        .select('user_id,tier,status,current_period_start,current_period_end', { count: 'exact' })
        .eq('user_id', id).limit(MAX_ROWS).abortSignal(signal),
      walletDb().from('payments')
        .select('user_id,status,period_start,period_end', { count: 'exact' })
        .eq('user_id', id).limit(MAX_ROWS).abortSignal(signal),
    ]);
    if (subscriptions.error || payments.error ||
        !Array.isArray(subscriptions.data) || subscriptions.data.length !== subscriptions.count ||
        !Array.isArray(payments.data) || payments.data.length !== payments.count) return false;

    // An overdue "active" row is unresolved. Only fully closed history is safe.
    const clearSubscriptions = subscriptions.data.every(row =>
      row.user_id === id && ['PRO', 'ELITE'].includes(row.tier) &&
      ['canceled', 'cancelled', 'expired'].includes(row.status) &&
      ended(row.current_period_start, row.current_period_end, startedAt));
    const clearPayments = payments.data.every(row =>
      row.user_id === id && (['failed', 'cancelled', 'refunded'].includes(row.status) ||
        (['paid', 'partially_refunded'].includes(row.status) && ended(row.period_start, row.period_end, startedAt))));
    return clearSubscriptions && clearPayments;
  } catch {
    // An optional ad lookup must never prevent an account/credit refresh.
    return false;
  }
}

// The balance read for displayed credits can already reflect a restore that
// was not visible during authentication. Never approve conflicting snapshots.
export function adDecision(historyClear: boolean, balances: Wallet | null, startedAt: number) {
  const age = Date.now() - startedAt;
  const adEligible = historyClear === true && noPlan(balances) && age >= 0 && age < MAX_AGE_MS;
  return { adEligible, adVerifiedAt: adEligible ? startedAt : null };
}
