import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { HttpError } from '@/lib/http';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), feature: vi.fn(), settings: vi.fn(), db: vi.fn(),
  getModel: vi.fn(), getModels: vi.fn(), available: vi.fn(), router: vi.fn(),
  reserve: vi.fn(), settle: vi.fn(), release: vi.fn(), estimate: vi.fn(), log: vi.fn(), attachments: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireUserApi: mocks.auth }));
vi.mock('@/lib/features', () => ({ requireFeature: mocks.feature }));
vi.mock('@/lib/settings', () => ({ getSettings: mocks.settings }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: mocks.db }));
vi.mock('@/lib/models', () => ({ getModel: mocks.getModel, getAllTextModels: mocks.getModels, canUseTier: () => true, isChatCapable: () => true }));
vi.mock('@/lib/prompt', () => ({ buildSystemPrompt: () => 'Be helpful.' }));
vi.mock('@/lib/history', () => ({ buildHistory: () => [] }));
vi.mock('@/lib/ai-router', () => ({ aiRouterFetch: mocks.router }));
vi.mock('@/lib/attachments', async () => { const { z } = await import('zod'); return {
  AttachmentIds: z.array(z.string()), prepareChatAttachments: mocks.attachments, validateAttachments: async () => [],
}; });
vi.mock('@/lib/credits', () => ({ getAvailableCredits: mocks.available, creditMultiplierFor: () => 1, creditsFor: (usd: number) => Math.ceil(usd * 10000) }));
vi.mock('@/lib/generations', () => ({ reserveGeneration: mocks.reserve, settleGeneration: mocks.settle, releaseGeneration: mocks.release, generationEstimate: mocks.estimate }));
vi.mock('@/lib/usage', () => ({ logUsage: mocks.log }));
import { POST } from '@/app/api/chat/route';

const userId = '11111111-1111-4111-8111-111111111111';
const conversationId = '22222222-2222-4222-8222-222222222222';
const userMessageId = '33333333-3333-4333-8333-333333333333';
const model = { id: 'test/model', tier: 'free', enabled: true, name: 'Test', provider: 'test', sort: 0, pricePromptPerM: 1, context: 32000 };
let userMessage: { id: string; content: string; attachments: unknown[]; created_at: string };
let conversation: { id: string; mode: null } | null;
const request = (data: Record<string, unknown> = {}) => new NextRequest('https://online.example.test/api/chat', {
  method: 'POST', body: JSON.stringify({ conversationId, userMessageId, model: model.id, ...data }),
  headers: { 'Content-Type': 'application/json' },
});
const stream = (text = 'Hello') => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.002 } })}\n\ndata: [DONE]\n`, { headers: { 'x-ilm-model': model.id, 'x-ilm-provider': 'openrouter' } });

beforeEach(() => {
  vi.resetAllMocks();
  conversation = { id: conversationId, mode: null };
  userMessage = { id: userMessageId, content: 'Question', attachments: [], created_at: '2026-01-01T00:00:00Z' };
  mocks.auth.mockResolvedValue({ profile: { id: userId, plan: 'free' }, isAdmin: false });
  mocks.feature.mockResolvedValue({});
  mocks.settings.mockResolvedValue({ maintenance_mode: false, max_history_messages: 20 });
  mocks.getModel.mockResolvedValue(model); mocks.getModels.mockResolvedValue([model]);
  mocks.available.mockResolvedValue(5000); mocks.estimate.mockReturnValue(100);
  mocks.reserve.mockResolvedValue('reservation-id'); mocks.settle.mockResolvedValue({ charged: 20 }); mocks.release.mockResolvedValue(undefined);
  mocks.router.mockImplementation(async () => stream());
  mocks.attachments.mockResolvedValue({ content: 'Photo text', imageAnalysis: { costUsd: 1, promptTokens: 100, completionTokens: 100, model: 'gemini' } });
  mocks.db.mockReturnValue({ from: mocks.from });
  mocks.from.mockImplementation((table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'lt', 'order']) chain[method] = vi.fn(() => chain);
    chain.maybeSingle = vi.fn(async () => ({ data: table === 'conversations' ? conversation : userMessage, error: null }));
    chain.limit = vi.fn(async () => ({ data: [], error: null }));
    return chain;
  });
});

describe('chat shared-wallet lifecycle', () => {
  it('reserves before provider work and atomically settles a saved reply with its turn metadata', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Hello');
    expect(mocks.reserve.mock.invocationCallOrder[0]).toBeLessThan(mocks.router.mock.invocationCallOrder[0]);
    expect(mocks.reserve).toHaveBeenCalledWith(expect.objectContaining({ userId, key: `chat:${userMessageId}:${model.id}`, maxCredits: 100 }));
    expect(mocks.router).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ max_tokens: 4096 }) }));
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'reservation-id', userId, charge: 20,
      message: { conversation_id: conversationId, content: 'Hello', meta: { turn: userMessageId, requested_model: model.id, provider: 'openrouter', partial: false } },
    }));
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.log).not.toHaveBeenCalled(); // SQL writes the successful usage once.
  });

  it('delivers text before the provider has finished', async () => {
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const enc = new TextEncoder();
    mocks.router.mockResolvedValue(new Response(new ReadableStream({ start(c) { upstream = c; } }), { headers: { 'x-ilm-model': model.id } }));
    const reader = (await POST(request())).body!.getReader();
    upstream.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hel' } }] })}\n`));
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('Hel');
    expect(mocks.settle).not.toHaveBeenCalled();
    upstream.enqueue(enc.encode(`data: ${JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.002 } })}\n`));
    upstream.close();
    await reader.read();
    expect(mocks.settle).toHaveBeenCalledOnce();
  });

  it('still charges and saves the whole answer when the reader disconnects early', async () => {
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const enc = new TextEncoder();
    mocks.router.mockResolvedValue(new Response(new ReadableStream({ start(c) { upstream = c; } }), { headers: { 'x-ilm-model': model.id } }));
    const reader = (await POST(request())).body!.getReader();
    upstream.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hel' } }] })}\n`));
    await reader.read();
    await reader.cancel();
    upstream.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'lo' } }] })}\n`));
    upstream.enqueue(enc.encode(`data: ${JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.002 } })}\n`));
    upstream.close();
    await vi.waitFor(() => expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ charge: 20, message: expect.objectContaining({ content: 'Hello' }) })));
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it('releases its reserve when the provider request fails', async () => {
    mocks.router.mockRejectedValue(new HttpError(502, 'upstream unavailable'));
    expect((await POST(request())).status).toBe(502);
    expect(mocks.release).toHaveBeenCalledWith('reservation-id', userId, false);
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it('releases an empty response without a credit debit', async () => {
    mocks.router.mockResolvedValue(new Response('data: [DONE]\n'));
    await (await POST(request())).text();
    expect(mocks.release).toHaveBeenCalledWith('reservation-id', userId, false);
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it.each([402, 409])('does not call the provider when reservation fails with %i', async (status) => {
    mocks.reserve.mockRejectedValue(new HttpError(status, 'reservation rejected'));
    expect((await POST(request())).status).toBe(status);
    expect(mocks.router).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it('shows a persistence warning and releases a failed settlement instead of reporting a saved answer', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.settle.mockRejectedValue(new Error('database unavailable'));
    const text = await (await POST(request())).text();
    expect(text).toContain('This answer could not be saved');
    expect(text).toContain('Hello'); // already streamed before settlement ran
    expect(mocks.release).toHaveBeenCalledWith('reservation-id', userId, false);
    errorLog.mockRestore();
  });

  it('does not charge administrators', async () => {
    mocks.auth.mockResolvedValue({ profile: { id: userId, plan: 'free' }, isAdmin: true });
    await (await POST(request())).text();
    expect(mocks.reserve).toHaveBeenCalledWith(expect.objectContaining({ isAdmin: true }));
    expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ charge: 0 }));
  });

  it('keeps already-settled photo analysis separate from the answer debit', async () => {
    userMessage.attachments = [{ asset_id: 'asset-id' }];
    await (await POST(request())).text();
    expect(mocks.attachments).toHaveBeenCalledWith('Question', ['asset-id'], userId, expect.objectContaining({ reservationKey: `${userMessageId}:${model.id}` }));
    expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ charge: 20,
      usage: expect.objectContaining({ usageDetails: expect.objectContaining({ imageAnalysisBilledSeparately: true }) }),
    }));
  });

  it('checks conversation ownership before reserving or calling a provider', async () => {
    conversation = null;
    expect((await POST(request())).status).toBe(404);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.router).not.toHaveBeenCalled();
  });
});
