import {beforeEach,describe,expect,it,vi} from 'vitest';
const io=vi.hoisted(()=>({fetch:vi.fn(),requireAdmin:vi.fn(),update:vi.fn(),flags:vi.fn()}));
vi.mock('@/lib/openrouter-direct',()=>({openRouterMediaFetch:io.fetch}));
vi.mock('@/lib/auth',()=>({requireAdminApi:io.requireAdmin}));
vi.mock('next/cache',()=>({revalidateTag:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({walletDb:vi.fn(),adminClient:()=>({from:()=>({
 select:()=>({in:()=>io.flags(),eq:()=>({single:()=>Promise.resolve({data:{config:{media_provider:'openrouter',openrouter_allowed_models:['google/gemini-3-pro-image']}},error:null})})}),
 update:(body:unknown)=>{io.update(body);return {eq:async()=>({error:null})}},
})})}));
vi.mock('@/lib/picsart-models',()=>({getPicsartModels:vi.fn()}));
import { openRouterAdminCatalog,openRouterImages,openRouterVideos,configuredMediaIds } from '@/lib/openrouter-media';
import { GET,PATCH } from '@/app/api/admin/media-models/route';
import { NextRequest } from 'next/server';
const image='recraft/recraft-v4.1-flash-v2', unknown='google/gemini-3-pro-image', stale='recraft/recraft-v4.1-pro', editing='recraft/remove-background';
const video='runway/gen-4.5', videoUnknown='bytedance/seedance-2.6', videoEdit='black-forest-labs/flux-video-upscale';
const row=(id:string,extra:Record<string,unknown>={})=>({id,name:id,description:'test metadata',...extra});
const vod=(id:string,s:Record<string,string>={},extra:Record<string,unknown>={})=>row(id,{supported_durations:[5],supported_resolutions:['720p'],supported_aspect_ratios:['16:9'],pricing_skus:s,input_modalities:[{type:'text'}],...extra});
const endpoint=(provider:string,price:unknown[])=>({endpoints:[{provider_tag:provider,pricing:price,supported_parameters:{aspect_ratio:{type:'enum',values:['1:1']}},input_modalities:[{type:'text'}]}]});
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
beforeEach(()=>{
 vi.resetAllMocks();io.requireAdmin.mockResolvedValue({profile:{id:'admin'}});
 io.flags.mockResolvedValue({data:[{key:'image_generation',config:{media_provider:'openrouter',openrouter_allowed_models:[image,unknown]}},{key:'video_generation',config:{media_provider:'openrouter',openrouter_allowed_models:[video]}}],error:null});
 io.fetch.mockImplementation(async({path,method}:{path:string;method:string})=>{
  expect(method).toBe('GET');
  if(path.startsWith('/providers/media-catalogue?')){
    const mode=new URL('https://worker.invalid'+path).searchParams.get('mode');
    if(mode==='image')return response({data:[row(image),row(unknown),row(stale),row(editing,{architecture:{input_modalities:['image']}}),row(image),row('../unsafe')],endpoints:{[image]:endpoint('recraft',[{billable:'output_image',unit:'image',cost_usd:.007}]),[stale]:endpoint('recraft',[{billable:'output_image',unit:'token',cost_usd:.001}])}});
    if(mode==='video')return response({data:[vod(video,{cents_per_second_output:'12'}),vod(videoUnknown,{video_tokens:'0.000007'}),vod(videoEdit,{cents_per_megapixel_second_precise:'3.5'},{required_input_modalities:['video']})],endpoints:{[video]:{data:{endpoints:[{tag:'runway'}]}}}});
  }
  if(path==='/providers/media-health')return response({ready:false,reason:'provider_auth_failed',providerStatus:401,workerLimitUsd:2,providerLimitUsd:null,providerRemainingUsd:null,providerReset:'unknown'});

  if(path==='/v1/images/models')return response({data:[row(image),row(unknown),row(stale),row(editing,{architecture:{input_modalities:['image']}}),row(image),row('../unsafe')]});
  if(path==='/v1/images/models/'+image+'/endpoints')return response(endpoint('recraft',[{billable:'output_image',unit:'image',cost_usd:.007}]));
  if(path==='/v1/images/models/'+stale+'/endpoints')return response(endpoint('recraft',[{billable:'output_image',unit:'token',cost_usd:.001}]));
  if(path==='/v1/videos/models')return response({data:[vod(video,{cents_per_second_output:'12'}),vod(videoUnknown,{video_tokens:'0.000007'}),vod(videoEdit,{cents_per_megapixel_second_precise:'3.5'},{required_input_modalities:['video']})]});
  if(path==='/openrouter/models/'+video+'/endpoints')return response({data:{endpoints:[{tag:'runway'}]}});
  throw Error('Unexpected path '+path);
 });
});
describe('read-only complete media discovery and explicit paid candidates',()=>{
 it('shows unknown, editor-only and stale price items without attempting their endpoint or generation',async()=>{
   const rows=await openRouterAdminCatalog('admin','image');
   expect(rows.map(m=>m.id)).toHaveLength(4);
   expect(rows.find(m=>m.id===image)).toMatchObject({canEnable:true,status:'verified',provider:'OpenRouter / recraft'});
   expect(rows.find(m=>m.id===stale)).toMatchObject({canEnable:false,status:'unavailable'});
   expect(rows.find(m=>m.id===unknown)).toMatchObject({canEnable:false,status:'review-required'});
   expect(rows.find(m=>m.id===editing)).toMatchObject({canEnable:false,status:'different-workflow'});
   expect(io.fetch).toHaveBeenCalledTimes(1);expect(io.fetch.mock.calls[0]![0].path).toContain('/providers/media-catalogue?mode=image');
 });
 it('keeps the full video catalogue but only returns reviewed candidates to the paid route',async()=>{
   const rows=await openRouterAdminCatalog('admin','video');
   expect(rows).toHaveLength(3);
   expect(rows.find(m=>m.id===video)).toMatchObject({canEnable:true,status:'verified'});
   expect(rows.find(m=>m.id===videoUnknown)).toMatchObject({canEnable:false,status:'review-required'});
   expect(rows.find(m=>m.id===videoEdit)).toMatchObject({canEnable:false,status:'different-workflow'});
   expect((await openRouterVideos('user',undefined,[videoUnknown])).length).toBe(0);
   expect((await openRouterImages('user',undefined,[unknown])).length).toBe(0);
   expect(configuredMediaIds({openrouter_allowed_models:[image,unknown,'*'],disabled_models:[unknown]})).toEqual([image]);
 });
 it('GET includes discovered items but never claims a stale allowlist entry is usable',async()=>{
   const result=await GET(new NextRequest('https://ilmai.online/api/admin/media-models'));
   expect(result.status).toBe(200);
   const body=await result.json();
   expect(body.image).toHaveLength(4);expect(body.video).toHaveLength(3);
   expect(body.image.find((m:{id:string})=>m.id===unknown)).toMatchObject({enabled:false,configuredAllowed:true,canEnable:false});
   expect(body.image.find((m:{id:string})=>m.id===image)).toMatchObject({enabled:true,configuredAllowed:true,canEnable:true});
   expect(io.update).not.toHaveBeenCalled();
 });
 it('rejects enable/default for newly discovered unreviewed IDs, permits revocation without contacting provider',async()=>{
   const request=(body:unknown)=>new NextRequest('https://ilmai.online/api/admin/media-models',{method:'PATCH',body:JSON.stringify(body)});
   for(const body of [{action:'set-enabled',mode:'image',modelId:unknown,enabled:true},{action:'set-default',mode:'image',modelId:unknown}]){
     expect((await PATCH(request(body))).status).toBe(409);
   }
   expect(io.update).not.toHaveBeenCalled();
   io.fetch.mockClear();
   expect((await PATCH(request({action:'set-enabled',mode:'image',modelId:unknown,enabled:false}))).status).toBe(200);
   expect(io.fetch).not.toHaveBeenCalled();
   expect(io.update).toHaveBeenCalledWith(expect.objectContaining({config:{media_provider:'openrouter',openrouter_allowed_models:[],disabled_models:[]}}));
 });
 it('returns independent health and other mode when one catalogue is rate-limited',async()=>{
   const previous=io.fetch.getMockImplementation()!;
   io.fetch.mockImplementation(async (arg:{path:string;method:string})=>arg.path.startsWith('/providers/media-catalogue?mode=image')?response({error:'rate limited'},429):previous(arg));
   const result=await GET(new NextRequest('https://ilmai.online/api/admin/media-models'));
   expect(result.status).toBe(200);const body=await result.json();
   expect(body.catalogueStatus).toEqual({image:'rate-limited',video:'available'});
   expect(body.image).toEqual([]);expect(body.video).toHaveLength(3);
   expect(body.mediaHealth).toMatchObject({status:'not-ready',reason:'provider_auth_failed',providerStatus:401});
   expect(io.update).not.toHaveBeenCalled();
 });
});
