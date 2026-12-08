import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, json } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { adminClient } from '@/lib/supabase/admin';
import { summarizeUsage, type Balances, type UsageRow } from '@/lib/usage-summary';

export const dynamic = 'force-dynamic';
const Query = z.object({ days: z.coerce.number().int().min(1).max(90).default(30), limit: z.coerce.number().int().min(1).max(200).default(100) });

/** The signed-in user's own usage + credit balances (JSON twin of the /usage page, used by the mobile app). */
export const GET = handle(async (req: NextRequest) => {
  const { profile } = await requireUserApi();
  const { days, limit } = Query.parse(Object.fromEntries(req.nextUrl.searchParams));
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const db = adminClient();
  const [{ data, error }, { data: balances, error: balanceError }] = await Promise.all([
    db.schema('wallet').from('usage_events')
      .select('id,kind,model,provider,prompt_tokens,completion_tokens,cost_usd,cost_pkr,credits_used,plan_credits_used,wallet_credits_used,credit_multiplier,status,error,created_at')
      .eq('app', 'online').eq('user_id', profile.id).gte('created_at', since).order('created_at', { ascending: false }).limit(limit),
    db.schema('wallet').rpc('get_credit_balances', { p_user: profile.id }),
  ]);
  if (error) throw error;
  if (balanceError) throw balanceError;
  return json({ days, ...summarizeUsage((data ?? []) as UsageRow[], balances as Balances, profile.plan) }, { headers: { 'Cache-Control': 'private, no-store' } });
});