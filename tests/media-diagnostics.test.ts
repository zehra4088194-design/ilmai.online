import {beforeEach,describe,it,expect,vi} from 'vitest';
const io=vi.hoisted(()=>({fetch:vi.fn()}));
vi.mock('@/lib/openrouter-direct',()=>({openRouterMediaFetch:io.fetch}));
import {mediaRejection,readMediaHealth,safeImageRequestOptions} from '@/lib/media-diagnostics';
describe('safe media diagnostics',()=>{
  beforeEach(()=>vi.resetAllMocks());
  it('returns bounded and classified, never raw provider messages',async()=>{
    const r=await mediaRejection(Response.json({error:{message:'secret prompt fixture',metadata:{limit_source:'openrouter_credits'}}},{status:402}),'image');
    expect(r.code).toBe('media_provider_balance');expect(r.status).toBe(402);expect(r.error.status).toBe(403);expect(r.error.message).not.toContain('secret prompt');
    const giant=await mediaRejection(new Response('x'.repeat(20*1024),{status:400}),'image');expect(giant.code).toBe('media_provider_parameters');
  });
  it('preserves only an allowed signed-worker key reason and numeric upstream status, never in the public error',async()=>{
    const exact='Media key needs an approved daily spending limit';
    const r=await mediaRejection(Response.json({error:exact,reason:'provider_reset_not_daily',providerStatus:200,key:'secret-fixture'},{status:403}),'image');
    expect(r.keyDiagnostic).toEqual({mediaKeyReason:'provider_reset_not_daily',mediaKeyProviderStatus:200});
    expect(r.error.message).not.toContain('provider_reset_not_daily');
    expect(JSON.stringify(r)).not.toContain('secret-fixture');
    for(const reason of ['secret-fixture','ready','health_unreachable','diagnostic_unavailable']){
      const v=await mediaRejection(Response.json({error:exact,reason,providerStatus:200},{status:403}),'video');expect(v.keyDiagnostic).toEqual({});
    }
    const invalid=await mediaRejection(Response.json({error:exact,reason:'provider_auth_failed',providerStatus:'secret-fixture'},{status:403}),'image');
    expect(invalid.keyDiagnostic).toEqual({mediaKeyReason:'provider_auth_failed'});
    for(const reason of ["media_key_format_invalid","media_request_aborted","provider_fetch_timeout","provider_fetch_aborted","provider_fetch_type_error","provider_redirect_rejected"]){
      const v=await mediaRejection(Response.json({error:exact,reason,providerStatus:302},{status:403}),'image');
      expect(v.keyDiagnostic).toEqual({mediaKeyReason:reason,mediaKeyProviderStatus:302});
      expect(v.error.message).not.toContain(reason);
    }
    const unrelated=await mediaRejection(Response.json({error:'other',reason:'provider_auth_failed',providerStatus:401},{status:403}),'image');
    expect(unrelated.keyDiagnostic).toEqual({});
  });
  it('records only known image option values and structured error field names',async()=>{
    expect(safeImageRequestOptions('seed',{resolution:'2K',aspect_ratio:'1:1',prompt:'private prompt',quality:'private-token'},0)).toEqual({provider:'seed',resolution:'2K',aspect_ratio:'1:1',referenceCount:0,count:1});
    expect(safeImageRequestOptions('private-token',{resolution:'private-token'},-1)).toEqual({count:1});
    const r=await mediaRejection(Response.json({error:{param:'resolution',message:'private prompt',metadata:{raw:'secret'}}},{status:400}),'image');
    expect(r.parameterDiagnostic).toEqual({mediaProviderParameter:'resolution'});
    expect(r.error.message).not.toContain('resolution');
    expect(JSON.stringify(r)).not.toContain('private prompt');
    const invalid=await mediaRejection(Response.json({error:{param:'private-token',metadata:{param:'signed-url'}}},{status:400}),'image');
    expect(invalid.parameterDiagnostic).toEqual({});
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
