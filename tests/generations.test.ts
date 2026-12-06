import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ onlineRpc: vi.fn(), walletRpc: vi.fn(), schema: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: () => ({ rpc: mocks.onlineRpc, schema: mocks.schema }) }));
import { generationEstimate, reserveGeneration, settleGeneration, releaseGeneration } from '@/lib/generations';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import type { ModelInfo } from '@/lib/models';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.schema.mockReturnValue({ rpc: mocks.walletRpc });
  mocks.onlineRpc.mockResolvedValue({ data: { charged: 7, messageId: 'message-id' }, error: null });
  mocks.walletRpc.mockResolvedValue({ data: { charged: 7 }, error: null });
});

describe('shared generation contracts', () => {
  it('settles a chat reply through the atomic online wrapper with ownership and usage arguments', async () => {
    const message = { conversation_id: 'conversation-id', content: 'Hello', meta: { turn: 'user-message-id' } };
    const result = await settleGeneration({ id: 'reservation-id', userId: 'owner-id', charge: 7,
      usage: { userId: 'owner-id', kind: 'chat', model: 'google/test', promptTokens: 20, completionTokens: 5, costUsd: 0.0007 }, message });
    expect(result.messageId).toBe('message-id');
    expect(mocks.onlineRpc).toHaveBeenCalledWith('settle_chat_generation', expect.objectContaining({
      p_id: 'reservation-id', p_user: 'owner-id', p_charge: 7, p_message: message,
      p_usage: expect.objectContaining({ model: 'google/test', provider: 'openrouter', prompt_tokens: 20, completion_tokens: 5 }),
    }));
    expect(mocks.walletRpc).not.toHaveBeenCalled();
  });

  it('routes media settlement to wallet without a message argument', async () => {
    await settleGeneration({ id: 'request-id', userId: 'owner-id', charge: 7,
      usage: { userId: 'owner-id', kind: 'image', model: 'provider::model', providerUsage: { images: 1 } }, result: { assetId: 'asset-id' } });
    expect(mocks.schema).toHaveBeenCalledWith('wallet');
    expect(mocks.walletRpc).toHaveBeenCalledWith('settle_generation', expect.objectContaining({
      p_result: { assetId: 'asset-id' }, p_usage: expect.objectContaining({ provider: 'provider', provider_usage: { images: 1 } }),
    }));
    expect(mocks.walletRpc.mock.calls[0][1]).not.toHaveProperty('p_message');
    expect(mocks.onlineRpc).not.toHaveBeenCalled();
  });

  it('surfaces atomic settlement errors instead of saving a separate message or ignoring the debit', async () => {
    mocks.onlineRpc.mockResolvedValue({ data: null, error: new Error('conversation_not_found') });
    await expect(settleGeneration({ id: 'r', userId: 'u', charge: 7, usage: { userId: 'u', kind: 'chat' },
      message: { conversation_id: 'foreign', content: 'x', meta: {} } })).rejects.toThrow('conversation_not_found');
    expect(mocks.walletRpc).not.toHaveBeenCalled();
  });

  it('reserves zero for admins and records the online app', async () => {
    mocks.walletRpc.mockResolvedValue({ data: { id: 'r', duplicate: false }, error: null });
    expect(await reserveGeneration({ userId: 'u', isAdmin: true, kind: 'chat', key: 'chat:turn:model', maxCredits: 99 })).toBe('r');
    expect(mocks.walletRpc).toHaveBeenCalledWith('reserve_generation', expect.objectContaining({ p_amount: 0, p_app: 'online', p_user: 'u' }));
  });

  it('maps insufficient reserves to 402 and duplicate requests to 409', async () => {
    const input = { userId: 'u', isAdmin: false, kind: 'chat' as const, key: 'key', maxCredits: 99 };
    mocks.walletRpc.mockResolvedValue({ data: null, error: { message: 'insufficient_credits' } });
    await expect(reserveGeneration(input)).rejects.toMatchObject({ status: 402 });
    mocks.walletRpc.mockResolvedValue({ data: { id: 'r', duplicate: true }, error: null });
    await expect(reserveGeneration(input)).rejects.toMatchObject({ status: 409 });
  });

  it('releases only the verified owner reservation and preserves cancellation', async () => {
    await releaseGeneration('r', 'u', true);
    expect(mocks.walletRpc).toHaveBeenCalledWith('release_generation', { p_id: 'r', p_user: 'u', p_cancelled: true });
  });

  it('includes per-request fees and model multipliers in the reservation bound', () => {
    const model = { context: 32000, pricePromptPerM: 0, priceCompletionPerM: 0, pricePerRequest: 0.01 } as ModelInfo;
    expect(generationEstimate([], model, DEFAULT_SETTINGS, 50, 4)).toBe(400);
  });

  it('recognizes real media content parts without treating words in a text prompt as an attachment', () => {
    const model = { context: 1000000, pricePromptPerM: 1, priceCompletionPerM: 0, pricePerRequest: 0 } as ModelInfo;
    const text = generationEstimate([{ role: 'user', content: 'Explain image_url and file_data' }], model, DEFAULT_SETTINGS, 50);
    const image = generationEstimate([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.test/photo' } }] }], model, DEFAULT_SETTINGS, 50);
    expect(text).toBeLessThan(10);
    expect(image).toBeGreaterThan(9000);
  });
});
