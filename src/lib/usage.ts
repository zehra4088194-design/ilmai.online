import 'server-only';
import { adminClient } from '@/lib/supabase/admin';

export type UsageInput = {
  userId: string | null;
  kind: 'chat' | 'compare' | 'image' | 'image_understanding' | 'video' | 'presentation' | 'test' | 'quiz' | 'suggest' | 'prompt_enhance' | 'conversation_title' | 'compare_summary' | 'website' | 'workspace';
  model?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  costUsd?: number;
  creditsUsed?: number;
  latencyMs?: number;
  status?: 'ok' | 'error';
  error?: string;
  provider?: string | null;
  providerUsage?: Record<string, unknown>;
  usageDetails?: Record<string, unknown>;
  modelTier?: string | null;
  creditMultiplier?: number;
  planCreditsUsed?: number;
  walletCreditsUsed?: number;
};

/** Fire-and-forget analytics row (never throws). */
export async function logUsage(u: UsageInput) {
  try {
    const { error } = await adminClient().schema('wallet').from('usage_events').insert({
      user_id: u.userId,
      app: 'online',
      kind: u.kind,
      model: u.model ?? null,
      prompt_tokens: u.promptTokens ?? 0,
      completion_tokens: u.completionTokens ?? 0,
      cost_usd: u.costUsd ?? 0,
      credits_used: u.creditsUsed ?? 0,
      provider: u.provider ?? null,
      provider_usage: u.providerUsage ?? {},
      usage_details: u.usageDetails ?? {},
      model_tier: u.modelTier ?? null,
      credit_multiplier: u.creditMultiplier ?? 1,
      plan_credits_used: u.planCreditsUsed ?? 0,
      wallet_credits_used: u.walletCreditsUsed ?? 0,
      latency_ms: u.latencyMs ?? null,
      status: u.status ?? 'ok',
      error: u.error?.slice(0, 500) ?? null,
    });
    if (error) console.error('[usage] failed to log', error);
  } catch (e) {
    console.error('[usage] failed to log', e);
  }
}

/** How many events of a kind a user produced in the last 24 h (used for daily caps on free-model features). */
export async function countLast24h(userId: string, kind: string) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const { count } = await adminClient().schema('wallet').from('usage_events').select('id', { count: 'exact', head: true })
    .eq('app', 'online').eq('user_id', userId).eq('kind', kind).gte('created_at', since);
  return count ?? 0;
}
