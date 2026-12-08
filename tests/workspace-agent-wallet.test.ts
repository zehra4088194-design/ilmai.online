import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { HttpError } from '@/lib/http';

const mocks = vi.hoisted(() => ({ sandbox: vi.fn(), router: vi.fn(), model: vi.fn(), models: vi.fn(), settings: vi.fn(),
  available: vi.fn(), estimate: vi.fn(), reserve: vi.fn(), settle: vi.fn(), release: vi.fn(), execute: vi.fn(),
  audit: vi.fn(), log: vi.fn(), insert: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/workspace/service', () => ({ sandboxFor: mocks.sandbox }));
vi.mock('@/lib/workspace/tools', () => ({ WORKSPACE_TOOLS: [], executeWorkspaceTool: mocks.execute }));
vi.mock('@/lib/workspace/manager', () => ({ audit: mocks.audit }));
vi.mock('@/lib/ai-router', () => ({ aiRouterFetch: mocks.router }));
vi.mock('@/lib/models', () => ({ getModel: mocks.model, getAllTextModels: mocks.models, canUseTier: () => true, isChatCapable: () => true }));
vi.mock('@/lib/settings', () => ({ getSettings: mocks.settings }));
vi.mock('@/lib/credits', () => ({ getAvailableCredits: mocks.available, creditMultiplierFor: () => 1, creditsFor: (usd: number) => Math.ceil(usd * 10000) }));
vi.mock('@/lib/generations', () => ({ reserveGeneration: mocks.reserve, settleGeneration: mocks.settle, releaseGeneration: mocks.release, generationEstimate: mocks.estimate }));
vi.mock('@/lib/usage', () => ({ logUsage: mocks.log }));
import { POST } from '@/app/api/workspaces/[id]/agent/route';

const userId = '11111111-1111-4111-8111-111111111111';
const workspaceId = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';
const model = { id: 'test/model', tier: 'free', enabled: true, sort: 0, pricePromptPerM: 1 };
const deps = { cfg: { maxToolIterations: 3 }, db: { from: mocks.from } };
const context = { auth: { profile: { id: userId, plan: 'free' }, isAdmin: false }, userId, deps, sb: {}, workspace: { id: workspaceId, conversation_id: 'conversation-id' } };
const request = () => new NextRequest('https://online.example.test/api/workspaces/agent', { method: 'POST', body: JSON.stringify({ prompt: 'Build a page', model: model.id, requestId }) });
const run = async () => {
  const response = await POST(request(), { params: Promise.resolve({ id: workspaceId }) });
  return { response, text: await response.text() };
};
const result = (content: string, tool = false) => Response.json({ choices: [{ message: { content, ...(tool ? { tool_calls: [{ id: 'call-id', type: 'function', function: { name: 'list_files', arguments: '{}' } }] } : {}) } }], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.001 } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.sandbox.mockResolvedValue(context); mocks.model.mockResolvedValue(model); mocks.models.mockResolvedValue([model]);
  mocks.settings.mockResolvedValue({}); mocks.available.mockResolvedValue(500); mocks.estimate.mockReturnValue(100);
  mocks.reserve.mockResolvedValueOnce('reserve-1').mockResolvedValue('reserve-2');
  mocks.settle.mockResolvedValue({ charged: 10 }); mocks.release.mockResolvedValue(undefined);
  mocks.router.mockResolvedValue(result('Done')); mocks.execute.mockResolvedValue({ ok: true });
  mocks.insert.mockImplementation((row: { role: string }) => row.role === 'user'
    ? { select: () => ({ single: async () => ({ data: { id: 'user-message-id' }, error: null }) }) }
    : Promise.resolve({ error: null }));
  const updated: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => Promise.resolve({ error: null }).then(resolve) };
  updated.eq = () => updated;
  mocks.from.mockReturnValue({ insert: mocks.insert, update: () => updated });
});

describe('workspace model-turn billing', () => {
  it('settles each turn before any tool execution or saved assistant result', async () => {
    mocks.router.mockReset().mockResolvedValueOnce(result('Inspecting', true)).mockResolvedValueOnce(result('Done'));
    const { response, text } = await run();
    expect(response.status).toBe(200);
    expect(text).toContain('"type":"done"');
    expect(mocks.reserve).toHaveBeenCalledTimes(2);
    expect(mocks.reserve).toHaveBeenNthCalledWith(1, expect.objectContaining({ kind: 'workspace', key: `workspace-agent:${requestId}:turn:1` }));
    expect(mocks.reserve).toHaveBeenNthCalledWith(2, expect.objectContaining({ key: `workspace-agent:${requestId}:turn:2` }));
    expect(mocks.settle).toHaveBeenCalledTimes(2);
    expect(mocks.settle.mock.invocationCallOrder[0]).toBeLessThan(mocks.execute.mock.invocationCallOrder[0]);
    const assistantIndex = mocks.insert.mock.calls.findIndex(([row]) => row.role === 'assistant');
    expect(assistantIndex).toBeGreaterThanOrEqual(0);
    expect(mocks.settle.mock.invocationCallOrder[1]).toBeLessThan(mocks.insert.mock.invocationCallOrder[assistantIndex]);
    expect(mocks.insert.mock.calls[assistantIndex][0].meta.credits_used).toBe(20);
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it('stops before provider work when the next step cannot be reserved', async () => {
    mocks.available.mockResolvedValue(1);
    const { text } = await run();
    expect(text).toContain('Not enough available credits to reserve');
    expect(mocks.router).not.toHaveBeenCalled();
    expect(mocks.insert.mock.calls.some(([row]) => row.role === 'assistant')).toBe(false);
  });

  it('does not expose an answer or execute its tools if settlement fails', async () => {
    mocks.router.mockResolvedValue(result('Unpaid answer', true));
    mocks.settle.mockRejectedValue(new Error('database unavailable'));
    const { text } = await run();
    expect(text).toContain('"type":"error"');
    expect(text).not.toContain('Unpaid answer');
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledWith('reserve-1', userId, false);
    expect(mocks.insert.mock.calls.some(([row]) => row.role === 'assistant')).toBe(false);
  });

  it('releases a failed provider request', async () => {
    mocks.router.mockResolvedValue(Response.json({ error: { message: 'upstream unavailable' } }, { status: 502 }));
    const { text } = await run();
    expect(text).toContain('upstream unavailable');
    expect(mocks.release).toHaveBeenCalledWith('reserve-1', userId, false);
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it('does not incur provider costs if the user message could not be saved', async () => {
    mocks.insert.mockReturnValue({ select: () => ({ single: async () => ({ data: null, error: new Error('write failed') }) }) });
    expect((await run()).text).toContain('Could not save your request');
    expect(mocks.router).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('keeps admin model turns free', async () => {
    mocks.sandbox.mockResolvedValue({ ...context, auth: { ...context.auth, isAdmin: true } });
    await run();
    expect(mocks.reserve).toHaveBeenCalledWith(expect.objectContaining({ isAdmin: true }));
    expect(mocks.settle).toHaveBeenCalledWith(expect.objectContaining({ charge: 0 }));
  });

  it('rejects replayed turn reservations before another provider call', async () => {
    mocks.reserve.mockReset().mockRejectedValue(new HttpError(409, 'Already submitted'));
    expect((await run()).text).toContain('Already submitted');
    expect(mocks.router).not.toHaveBeenCalled();
  });

  it('requires an owned workspace before any billing or history writes', async () => {
    mocks.sandbox.mockRejectedValue(new HttpError(404, 'Workspace not found'));
    expect((await run()).response.status).toBe(404);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
