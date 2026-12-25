import 'server-only';
import { z } from 'zod';
import { env } from '@/lib/env';

const Price = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  amount: z.number().finite().nonnegative(),
  provider: z.string().min(1),
});
const Plan = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  family: z.string(),
  cycle: z.enum(['monthly', 'annual', 'one_time', 'none']),
  tier: z.enum(['FREE', 'PRO', 'ELITE']),
  creditsPerPeriod: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  periodDays: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  features: z.array(z.string()).default([]),
  sortOrder: z.number().default(0),
  prices: z.array(Price).default([]),
  checkoutUrl: z.string().nullable().optional(),
});
const Credits = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().default(null);
const Payload = z.object({ plans: z.array(Plan), signupCredits: Credits, dailyFreeCreditTarget: Credits, generatedAt: z.string().optional(), transactionFeeRate: z.number().min(0).max(1).default(0) });
export type StudyPlan = z.infer<typeof Plan>;

export type PlansResult = { plans: StudyPlan[]; signupCredits: number | null; dailyFreeCreditTarget: number | null; transactionFeeRate: number; status: 'live' | 'stale' | 'unavailable' };

// Last good response, so a short ilmai.study outage does not blank the pricing page.
let lastGood: (Omit<PlansResult, 'status'> & { at: number }) | null = null;

/**
 * Plans exactly as set in the ilmai.study admin panel. Server-side uncached fetch on every pricing request, 4 s timeout,
 * graceful fallback (stale copy, else empty list - the page then links to ilmai.study).
 */
export async function getStudyPlans(): Promise<PlansResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${env.studyAppUrl}/api/public/plans?audience=online`, {
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`plans endpoint returned ${response.status}`);
    const parsed = Payload.parse(await response.json());
    const result = { plans: parsed.plans, signupCredits: parsed.signupCredits, dailyFreeCreditTarget: parsed.dailyFreeCreditTarget, transactionFeeRate: parsed.transactionFeeRate };
    lastGood = { at: Date.now(), ...result };
    return { ...result, status: 'live' };
  } catch (error) {
    console.warn('[pricing] ilmai.study plans unavailable:', error instanceof Error ? error.message : error);
    if (lastGood && Date.now() - lastGood.at <= 24 * 60 * 60 * 1000) return { plans: lastGood.plans, signupCredits: lastGood.signupCredits, dailyFreeCreditTarget: lastGood.dailyFreeCreditTarget, transactionFeeRate: lastGood.transactionFeeRate, status: 'stale' };
    return { plans: [], signupCredits: null, dailyFreeCreditTarget: null, transactionFeeRate: 0, status: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/** Checkout always goes to ilmai.study; never trust an absolute URL that points anywhere else. */
export function checkoutHref(plan: StudyPlan): string {
  const fallback = `${env.studyAppUrl}/checkout?plan=${encodeURIComponent(plan.id)}`;
  if (!plan.checkoutUrl) return fallback;
  try {
    const url = new URL(plan.checkoutUrl);
    return url.origin === new URL(env.studyAppUrl).origin && url.pathname === '/checkout' &&
      url.searchParams.get('plan') === plan.id && !url.username && !url.password
      ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

export function formatPrice(price: { currency: string; amount: number }): string {
  return new Intl.NumberFormat(price.currency === 'PKR' ? 'en-PK' : 'en-US', {
    style: 'currency', currency: price.currency, maximumFractionDigits: price.amount % 1 ? 2 : 0,
  }).format(price.amount);
}
