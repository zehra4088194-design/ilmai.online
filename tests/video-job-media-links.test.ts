import {beforeEach,describe,it,expect,vi} from 'vitest';
import type {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({auth:vi.fn(),sign:vi.fn(),from:vi.fn(),reconcile:vi.fn()}));
vi.mock('@/lib/auth',()=>({requireUserApi:m.auth}));
vi.mock('@/lib/storage/b2',()=>({signedDownloadUrl:m.sign,deleteObject:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({adminClient:()=>({from:m.from})}));
vi.mock('@/lib/picsart-models',()=>({picsartSubmitModel:vi.fn(),buildPicsartParams:vi.fn(),transferPicsartAsset:vi.fn(),picsartPollModel:vi.fn()}));
vi.mock('@/lib/openrouter-media',()=>({isOpenRouterMedia:vi.fn()}));
vi.mock('@/lib/openrouter-video-job',()=>({submitOpenRouterVideo:vi.fn()}));
vi.mock('@/lib/openrouter-video-reconcile',()=>({reconcileOpenRouterVideo:m.reconcile}));
vi.mock('@/lib/video-models',()=>({getVideoModels:vi.fn()}));
vi.mock('@/lib/media-launch-policy',()=>({mediaLaunch:vi.fn(),requireMediaFeature:vi.fn(),mediaSubmissionConfig:vi.fn(),assertPilotReady:vi.fn()}));
vi.mock('@/lib/attachments',()=>({validateAttachments:vi.fn()}));
import {GET as list} from '@/app/api/generate/video/route';
import {GET as poll} from '@/app/api/generate/video/[id]/route';

const uid='11111111-1111-4111-8111-111111111111',jobId='22222222-2222-4222-8222-222222222222',assetId='33333333-3333-4333-8333-333333333333';
const row={id:jobId,user_id:uid,status:'ready',media_asset_id:assetId,model:'x-ai/grok',prompt:'A forest',config:{provider:'openrouter'},credits_charged:42,provider_job_id:'provider-job'};
const asset={id:assetId,storage_key:'generated/'+uid+'/video.mp4'};
const req=new Request('https://fixture.invalid/api/generate/video/'+jobId) as NextRequest;
const checks:{table:string;key:string;value:unknown}[]=[];
function query(table:string,data:unknown,single:unknown){
 const q={select:()=>q,eq:(key:string,value:unknown)=>{checks.push({table,key,value});return q},in:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:single,error:null}),then:(resolve:(r:unknown)=>void)=>resolve({data,error:null})};
 return q;
}
function setup(jobs=[row],assets:typeof asset[]=[asset]){
 m.from.mockImplementation((table:string)=>{
   if(table==='video_jobs')return query(table,jobs,jobs[0]??null);
   if(table==='media_assets')return query(table,assets,assets[0]??null);
   throw new Error('Unexpected table '+table);
 });
}
beforeEach(()=>{vi.resetAllMocks();checks.length=0;m.auth.mockResolvedValue({profile:{id:uid},isAdmin:false});m.sign.mockResolvedValue('https://private-storage.invalid/video');m.reconcile.mockImplementation(async(j)=>j);setup()});
describe('video job app-origin media identifiers',()=>{
 it('only returns a ready owned asset id, retaining existing signed native URL',async()=>{
   const r=await list();expect(r.status).toBe(200);const body=await r.json();expect(body.jobs[0]).toMatchObject({mediaAssetId:assetId,downloadUrl:'https://private-storage.invalid/video'});
   expect(checks).toEqual(expect.arrayContaining([{table:'video_jobs',key:'user_id',value:uid},{table:'media_assets',key:'user_id',value:uid},{table:'media_assets',key:'kind',value:'video'},{table:'media_assets',key:'status',value:'ready'}]));
 });
 it('does not expose a linked id if the asset was not in the ready owned query',async()=>{
   setup([row],[]);const body=await (await list()).json();expect(body.jobs[0]).toMatchObject({mediaAssetId:null,downloadUrl:null});expect(m.sign).not.toHaveBeenCalled();
 });
 it('does not return the new web identifier for an active video job',async()=>{
   setup([{...row,status:'storing'}]);const body=await (await list()).json();expect(body.jobs[0].mediaAssetId).toBeNull();
 });
 it('poll response applies the same owned ready check and native compatibility',async()=>{
   const body=await (await poll(req,{params:Promise.resolve({id:jobId})})).json();expect(body.job).toMatchObject({mediaAssetId:assetId,downloadUrl:'https://private-storage.invalid/video'});
   expect(checks).toEqual(expect.arrayContaining([{table:'media_assets',key:'id',value:assetId},{table:'media_assets',key:'user_id',value:uid},{table:'media_assets',key:'kind',value:'video'},{table:'media_assets',key:'status',value:'ready'}]));
   setup([row],[]);const unavailable=await (await poll(req,{params:Promise.resolve({id:jobId})})).json();expect(unavailable.job).toMatchObject({mediaAssetId:null,downloadUrl:null});
 });
});
