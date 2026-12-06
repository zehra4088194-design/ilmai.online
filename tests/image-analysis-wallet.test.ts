import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '@/lib/http';

const mocks = vi.hoisted(() => ({ router: vi.fn(), reserve: vi.fn(), settle: vi.fn(), release: vi.fn(), models: vi.fn(), log: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: mocks.db }));
vi.mock('@/lib/storage/b2', () => ({ readObject: vi.fn(), signedDownloadUrl: async () => 'https://media.example.test/image.png' }));
vi.mock('@/lib/models', () => ({ getAllTextModels: mocks.models }));
vi.mock('@/lib/ai-router', () => ({ aiRouterChat: mocks.router }));
vi.mock('@/lib/generations', () => ({ reserveGeneration: mocks.reserve, settleGeneration: mocks.settle, releaseGeneration: mocks.release, generationEstimate: () => 100 }));
vi.mock('@/lib/credits', () => ({ creditsFor: (usd: number) => Math.ceil(usd * 10000) }));
vi.mock('@/lib/usage', () => ({ logUsage: mocks.log }));
import { prepareChatAttachments } from '@/lib/attachments';
import type { AppSettings } from '@/lib/settings';

const userId = '11111111-1111-4111-8111-111111111111';
const assetId = '22222222-2222-4222-8222-222222222222';
const options = { documents: false, isAdmin: false, settings: {} as AppSettings, reservationKey: 'turn:model' };
beforeEach(() => {
  vi.resetAllMocks();
  const result = { data: [{ id: assetId, user_id: userId, status: 'ready', storage_key: `attachments/${userId}/photo.png`, mime: 'image/png', kind: 'image', size_bytes: 10,
    meta: { name: 'Photo', attachment_verified: true } }], error: null };
  const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => Promise.resolve(result).then(resolve) };
  for (const method of ['from', 'select', 'in', 'eq']) chain[method] = () => chain;
  mocks.db.mockReturnValue(chain);
  mocks.models.mockResolvedValue([{ id: 'google/gemini-flash', enabled: true, vision: true, pricePromptPerM: 0.1, priceCompletionPerM: 0.4 }]);
  mocks.reserve.mockResolvedValue('image-reservation'); mocks.settle.mockResolvedValue({ charged: 3 }); mocks.release.mockResolvedValue(undefined);
  mocks.router.mockResolvedValue({ routedModel: 'gemini-flash', choices: [{ message: { content: 'Read text' } }], usage: { prompt_tokens: 20, completion_tokens: 3, cost: 0.0003 } });
});

describe('photo analysis shared wallet', () => {
  it('reserves before Gemini and settles actual usage separately from the answer model', async () => {
    const result = await prepareChatAttachments('Read this', [assetId], userId, options);
    expect(result.imageAnalysis?.costUsd).toBe(0.0003);
    expect(mocks.reserve.mock.invocationCallOrder[0]).toBeLessThan(mocks.router.mock.invocationCallOrder[0]);
    expect(mocks.reserve).toHaveBeenCalledWith(expect.objectContaining({ userId, kind: 'image_understanding', maxCredits: 100 }));
    expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ id: 'image-reservation', userId, charge: 3,
      usage: expect.objectContaining({ kind: 'image_understanding', provider: 'gemini' }) }));
    expect(mocks.log).not.toHaveBeenCalled();
  });
  it('never calls Gemini without an accepted credit reservation', async () => {
    mocks.reserve.mockRejectedValue(new HttpError(402, 'insufficient credits'));
    await expect(prepareChatAttachments('Read this', [assetId], userId, options)).rejects.toMatchObject({ status: 402 });
    expect(mocks.router).not.toHaveBeenCalled();
  });
  it('releases a failed provider attempt and does not expose unpaid analysis', async () => {
    mocks.router.mockRejectedValue(new Error('Gemini unavailable'));
    await expect(prepareChatAttachments('Read this', [assetId], userId, options)).rejects.toMatchObject({ status: 502 });
    expect(mocks.release).toHaveBeenCalledWith('image-reservation', userId);
    expect(mocks.settle).not.toHaveBeenCalled();
  });
  it('propagates settlement failure and releases instead of retrying another paid model', async () => {
    mocks.settle.mockRejectedValue(new Error('wallet unavailable'));
    await expect(prepareChatAttachments('Read this', [assetId], userId, options)).rejects.toThrow('wallet unavailable');
    expect(mocks.router).toHaveBeenCalledOnce();
    expect(mocks.release).toHaveBeenCalledWith('image-reservation', userId);
  });
  it('retains admin exemption from image-analysis charges', async () => {
    await prepareChatAttachments('Read this', [assetId], userId, { ...options, isAdmin: true });
    expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ charge: 0 }));
  });
});
