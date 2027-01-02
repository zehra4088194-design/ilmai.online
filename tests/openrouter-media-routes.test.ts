import {beforeEach,describe,it,expect,vi} from 'vitest';
const io=vi.hoisted(()=>({
  fetch:vi.fn(),reserve:vi.fn(),release:vi.fn(),rpc:vi.fn(),record:vi.fn(),asset:vi.fn(),put:vi.fn(),
  modelsImage:vi.fn(),modelsVideo:vi.fn(),flags:vi.fn(),balance:vi.fn(),insertJob:vi.fn(),updateJob:vi.fn(),
}));
vi.mock('@/lib/openrouter-direct',()=>({openRouterMediaFetch:io.fetch}));
vi.mock('@/lib/generations',()=>({reserveGeneration:io.reserve,releaseGeneration:io.release}));
vi.mock('@/lib/attachments',()=>({validateAttachments:vi.fn(async()=>[])}));
vi.mock('@/lib/storage/b2',()=>({assertStorageConfigured:vi.fn(),signedDownloadUrl:vi.fn(async()=> 'https://fixture.invalid/private'),putObject:io.put}));
vi.mock('@/lib/openrouter-media',async(importOriginal)=>({
  ...await importOriginal<typeof import('@/lib/openrouter-media')>(),
  openRouterImages:io.modelsImage,openRouterVideos:io.modelsVideo,
  mediaChargePolicy:async()=>({creditsPerUsd:10000,minimum:1,multiplier:2,maxProviderUsd:1}),
}));
vi.mock('@/lib/supabase/admin',()=>{
  function chain(data:unknown){
    const result={data,error:null};
    const q={eq:()=>q,select:()=>q,in:async()=>({count:0,error:null}),maybeSingle:async()=>result,single:async()=>result};
    return q;
  }
  return {adminClient:()=>({
    schema:()=>({rpc:io.rpc,from:()=>({update:(body:unknown)=>{io.record(body);return chain({id:'r'})}})}),
    rpc:io.rpc,
    from:(table:string)=>{
      if(table==='media_assets')return {insert:(body:unknown)=>{io.asset(body);return chain({id:'a',kind:'image',mime:'image/png',size_bytes:16,storage_key:'private',created_at:'now'})}};
      if(table==='video_jobs')return {
        select:()=>chain(null),
        insert:(body:Record<string,unknown>)=>{io.insertJob(body);return chain({...body,created_at:new Date().toISOString()})},
        update:(body:unknown)=>{io.updateJob(body);return chain({id:'j',status:'submitted'})},
      };
      throw new Error('unexpected DB table '+table);
    }
  }),walletDb:vi.fn()};
});
import { generateOpenRouterImage } from '@/lib/openrouter-image-generation';
import { submitOpenRouterVideo,openRouterVideoUsage } from '@/lib/openrouter-video-job';
import {mediaQuote} from '@/lib/openrouter-media-pricing';
const policy={creditsPerUsd:10000,minimum:1,multiplier:2,maxProviderUsd:1};
const uid='11111111-1111-4111-8111-111111111111';
const key='22222222-2222-4222-8222-222222222222';
const image={id:'recraft/recraft-v4.1-flash',name:'Recraft',description:'',provider:'recraft',params:{},pricing:[{billable:'output_image',unit:'image',cost_usd:.007}]};
const video={id:'x-ai/grok-imagine-video-1.5-lite',name:'Grok',description:'',provider:'xai',durations:[5],ratios:['16:9'],resolutions:['480p'],audio:true,frames:false,skus:{cents_per_video_output_second_480p:'2'}};
const config={media_provider:'openrouter',openrouter_allowed_models:[image.id,video.id],max_duration_seconds:10,max_concurrent_jobs:1};
const iBody={requestId:key,model:image.id,prompt:'A classroom illustration',maxCredits:175,count:1,referenceAssetIds:[]};
const vBody={requestId:key,model:video.id,prompt:'Slow camera pan',duration:5,resolution:'480p',aspectRatio:'16:9',generateAudio:false,maxCredits:2500};
beforeEach(()=>{
  vi.resetAllMocks();io.modelsImage.mockResolvedValue([image]);io.modelsVideo.mockResolvedValue([video]);io.reserve.mockResolvedValue('reservation');io.put.mockResolvedValue(null);
  const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0,0,0,0,0]).toString('base64');
  io.fetch.mockResolvedValue(new Response(JSON.stringify({id:'fixture-image',usage:{cost:.007},data:[{b64_json:png}]}),{status:200}));
  io.rpc.mockImplementation(async(name:string,body:Record<string,unknown>)=>name==='reserve_generation'?{data:{id:body.p_id,status:'reserved'},error:null}:(name==='heartbeat_video_reservation'||name==='assert_image_generation_active')?{data:{active:true},error:null}:{data:{charged:140,result:{assetId:'a'}},error:null});
});
describe('Guarded media routes with provider/wallet mocked',()=>{
  it('reserves before image generation and calls atomic publication with exact verified actual USD',async()=>{
    const response=await generateOpenRouterImage(uid,false,config,iBody);
    expect(response.status).toBe(200);
    expect(io.reserve).toHaveBeenCalledWith(expect.objectContaining({maxCredits:175}));
    expect(io.reserve.mock.invocationCallOrder[0]).toBeLessThan(io.fetch.mock.invocationCallOrder[0]);
    expect(io.fetch).toHaveBeenCalledWith(expect.objectContaining({path:'/v1/images?ilm_media_quote_micros=8750',body:expect.objectContaining({provider:{only:['recraft'],allow_fallbacks:false,data_collection:'deny'}})}));
    expect(io.asset).toHaveBeenCalledWith(expect.objectContaining({status:'pending',meta:expect.objectContaining({request_id:'reservation',provider:'openrouter'})}));
    expect(io.rpc).toHaveBeenCalledWith('complete_image_generation',expect.objectContaining({p_charge:140,p_usage:expect.objectContaining({cost_usd:.007})}));
    expect((await response.json()).creditsCharged).toBe(140);
  });
  it('rejects missing or stale quote before reserving or contacting provider',async()=>{
    for(const maxCredits of [undefined,174])await expect(generateOpenRouterImage(uid,false,config,{...iBody,maxCredits})).rejects.toMatchObject({status:409});
    expect(io.reserve).not.toHaveBeenCalled();expect(io.fetch).not.toHaveBeenCalled();
  });
  it('classifies a definite image key-limit rejection, records only safe evidence and releases once',async()=>{
    io.fetch.mockResolvedValue(new Response(JSON.stringify({error:'Media key needs an approved daily spending limit',reason:'provider_reset_not_daily',providerStatus:200,extra:'secret-fixture'}),{status:403}));
    await expect(generateOpenRouterImage(uid,false,config,iBody)).rejects.toMatchObject({status:403,code:'media_key_daily_limit_unverified'});
    expect(io.record).toHaveBeenCalledWith(expect.objectContaining({result:expect.objectContaining({mediaStatus:'rejected',reason:'media_key_daily_limit_unverified',providerStatus:403,mediaKeyReason:'provider_reset_not_daily',mediaKeyProviderStatus:200})}));
    expect(JSON.stringify(io.record.mock.calls)).not.toContain('secret-fixture');
    expect(io.release).toHaveBeenCalledTimes(1);
    expect(io.asset).not.toHaveBeenCalled();
  });
  it('never releases an ambiguous 409 image request',async()=>{
    io.fetch.mockResolvedValue(new Response('{}',{status:409}));
    await expect(generateOpenRouterImage(uid,false,config,iBody)).rejects.toMatchObject({status:503,code:'media_reconcile'});
    expect(io.record).toHaveBeenCalledWith(expect.objectContaining({result:expect.objectContaining({mediaStatus:'reconciliation_required',providerStatus:409})}));
    expect(io.release).not.toHaveBeenCalled();
    expect(io.fetch).toHaveBeenCalledTimes(1);
  });
  it('keeps ambiguous paid results out of the Library and preserves reconciliation evidence',async()=>{
    io.fetch.mockResolvedValue(new Response(JSON.stringify({id:'fixture-image',data:[{b64_json:'bad'}]})));
    await expect(generateOpenRouterImage(uid,false,config,iBody)).rejects.toMatchObject({status:503});
    expect(io.record).toHaveBeenCalledWith(expect.objectContaining({result:expect.objectContaining({mediaStatus:'provider_completed'})}));
    expect(io.release).not.toHaveBeenCalled();expect(io.asset).not.toHaveBeenCalled();expect(io.rpc).not.toHaveBeenCalledWith('complete_image_generation',expect.anything());
  });
  it('reserves model-specific video quote and requires lease before idempotent worker submission',async()=>{
    const jobId='gen-vid-fixture';
    io.fetch.mockResolvedValue(new Response(JSON.stringify({id:jobId,polling_url:'https://openrouter.ai/api/v1/videos/'+jobId}),{status:202}));
    const res=await submitOpenRouterVideo(uid,false,config,vBody);
    expect(res.status).toBe(202);
    expect(io.rpc).toHaveBeenCalledWith('reserve_generation',expect.objectContaining({p_amount:2500,p_kind:'video'}));
    expect(io.rpc).toHaveBeenCalledWith('heartbeat_video_reservation',expect.objectContaining({p_user:uid}));
    expect(io.rpc.mock.invocationCallOrder[1]).toBeLessThan(io.fetch.mock.invocationCallOrder[0]);
    expect(io.fetch).toHaveBeenCalledWith(expect.objectContaining({path:expect.stringMatching(/\/v1\/videos\?ilm_idempotency=.+&ilm_media_quote_micros=125000$/),body:expect.objectContaining({provider:{only:['xai'],data_collection:'deny'}})}));
  });
  it('does not submit if durable lease fails and does not release ambiguous accepted job',async()=>{
    io.rpc.mockImplementation(async(name:string,body:Record<string,unknown>)=>name==='reserve_generation'?{data:{id:body.p_id,status:'reserved'},error:null}:{data:{active:false},error:null});
    await expect(submitOpenRouterVideo(uid,false,config,vBody)).rejects.toMatchObject({status:503});
    expect(io.fetch).not.toHaveBeenCalled();
    io.rpc.mockImplementation(async(name:string,body:Record<string,unknown>)=>name==='reserve_generation'?{data:{id:body.p_id,status:'reserved'},error:null}:{data:{active:true},error:null});
    io.fetch.mockRejectedValue(new Error('timeout'));
    expect((await submitOpenRouterVideo(uid,false,config,vBody)).status).toBe(202);
    expect(io.rpc).not.toHaveBeenCalledWith('fail_video_job',expect.anything());
  });
  it('charges actual video cost only within the immutable reservation',()=>{
    const quote=mediaQuote(.1,policy);
    const job={config:{quote},credits_reserved:quote.reservedCredits};
    expect(openRouterVideoUsage(job,{cost:.08})).toMatchObject({charge:1600,costUsd:.08});
    expect(()=>openRouterVideoUsage(job,{cost:.2})).toThrow();
    expect(()=>openRouterVideoUsage(job,{})).toThrow();
  });
});
