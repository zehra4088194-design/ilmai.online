import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { HttpError } from '@/lib/http';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), flags: vi.fn(), walletRpc: vi.fn(), onlineRpc: vi.fn(), aiChat: vi.fn(),
  textModels: vi.fn(), videoModels: vi.fn(), submit: vi.fn(), params: vi.fn(),
  count: vi.fn(), insert: vi.fn(), update: vi.fn(), registryUpdate: vi.fn(),
}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/auth', () => ({ requireUserApi: mocks.auth }));
vi.mock('@/lib/settings', () => ({ getSettings: async () => ({}) }));
vi.mock('@/lib/models', () => ({ getAllTextModels: mocks.textModels, canUseTier: () => true }));
vi.mock('@/lib/ai-router', () => ({ aiRouterChat: mocks.aiChat }));
vi.mock('@/lib/video-models', () => ({ getVideoModels: mocks.videoModels }));
vi.mock('@/lib/picsart-models', () => ({ picsartSubmitModel: mocks.submit, buildPicsartParams: mocks.params }));
vi.mock('@/lib/attachments', () => ({ validateAttachments: vi.fn(async () => []) }));
vi.mock('@/lib/storage/b2', () => ({ signedDownloadUrl: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ adminClient: () => ({
  from: (table: string) => {
    if (table === 'feature_flags') return { select: () => ({ order: mocks.flags }) };
    if (table === 'video_jobs') return {
      select: () => ({ eq: () => ({ in: mocks.count }) }),
      insert: (body: unknown) => { mocks.insert(body); return { select: () => ({ single: async () => ({ error: null }) }) }; },
      update: (body: unknown) => { mocks.update(body); return { eq: () => ({ eq: () => ({ select: () => ({ single: async () => ({ data: { id: 'fixture-job', status: 'submitted' }, error: null }) }) }) }) }; },
    };
    throw new Error('Unexpected table '+table);
  },
  schema: (schema: string) => {
    if (schema !== 'wallet') throw new Error('Unexpected schema');
    return { rpc: mocks.walletRpc, from: () => ({ update: (body: unknown) => { mocks.registryUpdate(body); return { eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }; } }) };
  },
  rpc: mocks.onlineRpc,
}) }));
import { POST as presentation } from '@/app/api/generate/presentation/route';
import { POST as video } from '@/app/api/generate/video/route';
import { stateFor, type FeatureFlag } from '@/lib/features';

const uid = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const pReq = () => new Request('http://localhost/api/generate/presentation', { method: 'POST', body: JSON.stringify({ requestId, topic: 'Photosynthesis', slides: 3, language: 'English' }) }) as NextRequest;
const vReq = () => new Request('http://localhost/api/generate/video', { method: 'POST', body: JSON.stringify({ requestId, prompt: 'A forest', duration: 5, aspectRatio: '16:9' }) }) as NextRequest;
const feature = (key: 'presentations' | 'video_generation', config = {}): FeatureFlag => ({ key, label: key, description: '', icon: '', enabled: true, visible: true, coming_soon: false, min_plan: 'free', sort_order: 1, config });
const deck = { title: 'Photosynthesis', slides: [{ type: 'title', title: 'Photosynthesis' }, { type: 'bullets', title: 'Light', bullets: ['Plants use light.'] }, { type: 'closing', title: 'Recap' }] };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ profile: { id: uid, plan: 'free' }, isAdmin: false });
  mocks.flags.mockResolvedValue({ data: [feature('presentations', { generation_cost: 10 }), feature('video_generation', { credits_per_second: 4 })], error: null });
  mocks.walletRpc.mockResolvedValue({ data: { id: 'reservation', status: 'reserved' }, error: null });
  mocks.textModels.mockResolvedValue([{ id: 'fixture/model', enabled: true, tier: 'free', isDefault: true }]);
  mocks.aiChat.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(deck) } }], usage: { prompt_tokens: 7, completion_tokens: 23, cost: 0 }, routedModel: 'fixture/model', provider: 'fixture' });
  mocks.videoModels.mockResolvedValue([{ id: 'fixture/video', supportedDurations: [5], supportedAspectRatios: ['16:9'], supportedResolutions: ['720p'], generateAudio: false, supportedFrameImages: [] }]);
  mocks.count.mockResolvedValue({ count: 0, error: null });
  mocks.params.mockReturnValue({ prompt: 'A forest' });
  mocks.submit.mockResolvedValue('fixture-provider-job');
});

describe('presentation and video routes (all providers/wallet mocked)', () => {
  it.each([[presentation,pReq], [video,vReq]])('rejects unauthorized requests before provider or DB use', async (route, req) => {
    mocks.auth.mockRejectedValue(new HttpError(401, 'Please sign in'));
    expect((await route(req())).status).toBe(401);
    expect(mocks.flags).not.toHaveBeenCalled();
    expect(mocks.walletRpc).not.toHaveBeenCalled();
    expect(mocks.aiChat).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it.each([[presentation,pReq,'presentations'], [video,vReq,'video_generation']] as const)('rejects disabled and locked routes before wallet/provider calls', async (route, req, key) => {
    for (const flag of [{ ...feature(key), enabled: false }, { ...feature(key), min_plan: 'elite' }, { ...feature(key), min_plan: 'invalid' }]) {
      mocks.flags.mockResolvedValue({ data: [flag], error: null });
      expect((await route(req())).status).toBe(403);
    }
    expect(mocks.walletRpc).not.toHaveBeenCalled();
    expect(mocks.aiChat).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it('reserves presentation credits before provider, then settles validated deck', async () => {
    const response = await presentation(pReq());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ deck: { title: deck.title }, creditsCharged: 10 });
    expect(mocks.walletRpc).toHaveBeenCalledWith('reserve_generation', expect.objectContaining({ p_user: uid, p_amount: 10, p_kind: 'presentation' }));
    expect(mocks.walletRpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.aiChat.mock.invocationCallOrder[0]);
    expect(mocks.walletRpc).toHaveBeenCalledWith('settle_generation', expect.objectContaining({ p_charge: 10, p_user: uid }));
  });
  it('releases the presentation reservation if the model returns malformed data', async () => {
    mocks.aiChat.mockResolvedValue({ choices: [{ message: { content: 'not-json' } }] });
    expect((await presentation(pReq())).status).toBe(502);
    expect(mocks.walletRpc).toHaveBeenCalledWith('release_generation', expect.objectContaining({ p_user: uid }));
    expect(mocks.walletRpc).not.toHaveBeenCalledWith('settle_generation', expect.anything());
  });
  it('reserves the configured video amount before provider submission and stores a queued job', async () => {
    const response = await video(vReq());
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ job: { status: 'submitted' }, duplicate: false });
    expect(mocks.walletRpc).toHaveBeenCalledWith('reserve_generation', expect.objectContaining({ p_user: uid, p_amount: 20, p_kind: 'video' }));
    expect(mocks.walletRpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.submit.mock.invocationCallOrder[0]);
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: uid, status: 'queued', credits_reserved: 20 }));
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'submitted', provider_job_id: 'fixture-provider-job' }));
  });
  it('fails the video job and invokes the atomic release RPC when submission fails', async () => {
    mocks.submit.mockRejectedValue(new Error('mock provider error'));
    expect((await video(vReq())).status).toBe(502);
    expect(mocks.onlineRpc).toHaveBeenCalledWith('fail_video_job', expect.objectContaining({ p_user: uid, p_status: 'failed' }));
  });
  it('never lists hidden or invalid-tier features as active', () => {
    expect(stateFor({ ...feature('presentations'), visible: false }, 'free', false)).toBe('hidden');
    expect(stateFor({ ...feature('presentations'), min_plan: 'invalid' as never }, 'elite', false)).toBe('locked_plan');
  });
});
