import {beforeEach,describe,it,expect,vi} from 'vitest';
const io=vi.hoisted(()=>({fetch:vi.fn()}));
vi.mock('@/lib/ai-router',()=>({aiRouterFetch:io.fetch}));
import {mediaRejection,readMediaHealth} from '@/lib/media-diagnostics';
describe('safe media diagnostics',()=>{
  beforeEach(()=>vi.resetAllMocks());
  it('returns bounded and classified, never raw provider messages',async()=>{
    const r=await mediaRejection(Response.json({error:{message:'secret prompt fixture',metadata:{limit_source:'openrouter_credits'}}},{status:402}),'image');
    expect(r.code).toBe('media_provider_balance');expect(r.status).toBe(402);expect(r.error.status).toBe(403);expect(r.error.message).not.toContain('secret prompt');
    const giant=await mediaRejection(new Response('x'.repeat(20*1024),{status:400}),'image');expect(giant.code).toBe('media_provider_parameters');
  });
  it('reports only validated health state, no credentials and no paid submission',async()=>{
    io.fetch.mockResolvedValueOnce(Response.json({ready:true,workerLimitUsd:2,providerLimitUsd:2,key:'never-return'}));
    expect(await readMediaHealth('admin')).toMatchObject({status:'ready',reason:'ready',workerLimitUsd:2,providerLimitUsd:2});
    expect(io.fetch).toHaveBeenCalledWith(expect.objectContaining({method:'GET',path:'/providers/media-health'}));
    io.fetch.mockResolvedValueOnce(Response.json({ready:true,workerLimitUsd:2,providerLimitUsd:3}));
    expect((await readMediaHealth('admin')).status).toBe('not-ready');
    io.fetch.mockRejectedValueOnce(new Error('secret'));
    expect(await readMediaHealth('admin')).toMatchObject({status:'unreachable',reason:'health_unreachable',workerLimitUsd:null,providerLimitUsd:null});
  });
  it('validates the exact read-only reason and fields, strips injected content',async()=>{
    io.fetch.mockResolvedValueOnce(Response.json({ready:false,reason:'provider_reset_not_daily',workerLimitUsd:2,providerLimitUsd:2,providerRemainingUsd:2,providerReset:'weekly',providerStatus:200,key:'must-not-leak'}));
    const health=await readMediaHealth('admin');
    expect(health).toEqual({status:'not-ready',reason:'provider_reset_not_daily',workerLimitUsd:2,providerLimitUsd:2,providerRemainingUsd:2,providerReset:'weekly',providerStatus:200});
    io.fetch.mockResolvedValueOnce(Response.json({ready:true,reason:'ready',workerLimitUsd:2,providerLimitUsd:2,providerRemainingUsd:2,providerReset:'daily',providerStatus:200}));
    expect((await readMediaHealth('admin')).status).toBe('ready');
    io.fetch.mockResolvedValueOnce(Response.json({ready:true,reason:'raw secret string',workerLimitUsd:2,providerLimitUsd:2,providerRemainingUsd:2,providerReset:'not safe',providerStatus:900}));
    expect(await readMediaHealth('admin')).toMatchObject({status:'not-ready',reason:'diagnostic_unavailable',providerReset:'unknown',providerStatus:null});
  });
});
