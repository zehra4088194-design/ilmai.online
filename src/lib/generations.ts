import 'server-only';
import { randomUUID } from 'node:crypto';
import { adminClient } from '@/lib/supabase/admin';
import { HttpError } from '@/lib/http';
import { creditsFor } from '@/lib/credits';
import type { AppSettings } from '@/lib/settings';
import type { ModelInfo } from '@/lib/models';
import type { UsageInput } from '@/lib/usage';

type Kind = 'chat' | 'compare' | 'image' | 'image_understanding' | 'video' | 'presentation' | 'test' | 'website' | 'workspace';

export function generationEstimate(messages: unknown[], model: ModelInfo, settings: AppSettings, maxTokens: number, multiplier = 1) {
  const serialized = JSON.stringify(messages);
  const hasMedia = messages.some((message) => {
    if (!message || typeof message !== 'object' || !('content' in message) || !Array.isArray(message.content)) return false;
    return message.content.some((part: unknown) => {
      if (!part || typeof part !== 'object' || !('type' in part)) return false;
      return part.type === 'image_url' || (part.type === 'file' && 'file' in part);
    });
  });
  // This adapter has no provider token-count preflight for images/PDFs. Reserve the input context
  // bound instead of inventing a per-image price; the unused hold is released by settlement.
  const inputTokens = hasMedia
    ? Math.max(0, model.context - maxTokens) : Buffer.byteLength(serialized, 'utf8') + messages.length * 16;
  if (inputTokens + maxTokens > model.context)
    throw new HttpError(400, 'This conversation exceeds the selected model context. Start a new chat or choose a larger model.');
  const maxCost = (inputTokens * model.pricePromptPerM + maxTokens * model.priceCompletionPerM) / 1e6 + model.pricePerRequest;
  return creditsFor(maxCost, inputTokens + maxTokens, settings, multiplier);
}

export async function reserveGeneration(input: { userId: string; isAdmin: boolean; kind: Kind; key: string; maxCredits: number }) {
  if (!Number.isSafeInteger(input.maxCredits) || input.maxCredits < 0) throw new HttpError(500, 'Invalid generation price');
  const { data, error } = await adminClient().schema('wallet').rpc('reserve_generation', {
    p_id: randomUUID(), p_user: input.userId, p_key: input.key, p_kind: input.kind, p_amount: input.isAdmin ? 0 : input.maxCredits, p_app: 'online',
  });
  if (error?.message.includes('insufficient_credits')) throw new HttpError(402, `Not enough available credits. This request reserves up to ${input.maxCredits} credits.`, 'out_of_credits');
  if (error) throw error;
  const r = data as { id: string; duplicate: boolean; status: string; result: unknown };
  if (r.duplicate) throw new HttpError(409, 'This generation request has already been submitted. Open its history instead of resending.', 'duplicate_generation');
  return r.id;
}

export async function settleGeneration(input: { id: string; userId: string; charge: number; usage: UsageInput; result?: Record<string, unknown>; message?: { conversation_id: string; content: string; meta: Record<string, unknown> } }) {
  const u = input.usage;
  const args = {
    p_id: input.id, p_user: input.userId, p_charge: input.charge,
    p_usage: {
      model: u.model, provider: u.provider ?? (u.model?.includes('::') ? u.model.split('::')[0] : 'openrouter'),
      prompt_tokens: u.promptTokens ?? 0, completion_tokens: u.completionTokens ?? 0,
      cost_usd: u.costUsd ?? 0, latency_ms: u.latencyMs ?? null,
      provider_usage: u.providerUsage ?? {}, usage_details: u.usageDetails ?? {},
      model_tier: u.modelTier ?? null, credit_multiplier: u.creditMultiplier ?? 1,
    },
    p_result: input.result ?? null,
  };
  // Chat replies: charge the shared wallet AND save the assistant message in one transaction (schema online).
  // Everything else (media, tests, presentations): ledger-only settle in the shared wallet.
  const { data, error } = input.message
    ? await adminClient().rpc('settle_chat_generation', { ...args, p_message: input.message })
    : await adminClient().schema('wallet').rpc('settle_generation', args);
  if (error) throw error;
  return data as { charged: number; balance?: number; messageId?: string };
}

export async function releaseGeneration(id: string, userId: string, cancelled = false) {
  const { error } = await adminClient().schema('wallet').rpc('release_generation', { p_id: id, p_user: userId, p_cancelled: cancelled });
  if (error) throw error;
}
