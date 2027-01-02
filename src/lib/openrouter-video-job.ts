import 'server-only';
import { randomUUID } from 'crypto';
import { adminClient } from '@/lib/supabase/admin';
import { HttpError, json } from '@/lib/http';
import { assertStorageConfigured } from '@/lib/storage/b2';
import { openRouterMediaFetch } from '@/lib/openrouter-direct';
import { mediaRejection } from './media-diagnostics';
import { allowedMediaModel, mediaChargePolicy, openRouterVideos, configuredMediaIds, requireMediaQuote, type OpenRouterVideo } from './openrouter-media';
import { actualMediaCharge, videoUsd, type MediaQuote } from './openrouter-media-pricing';

type VideoBody={requestId:string;maxCredits?:number;prompt:string;model?:string;duration?:number;aspectRatio?:string;resolution?:string;generateAudio?:boolean;firstFrameAssetId?:string};
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const validJobId=(v:unknown):v is string=>typeof v==='string'&&/^gen-vid-[A-Za-z0-9_-]{1,180}$/.test(v);
export const openRouterVideoJobId=validJobId;
export async function heartbeatVideo(jobId:string,userId:string) {
  const r=await adminClient().rpc('heartbeat_video_reservation',{p_job:jobId,p_user:userId});
  if(r.error)throw new HttpError(503,'Media reconciliation is not configured','video_reconciliation_not_ready');
  return object(r.data).active===true;
}
export function buildVideoProviderBody(model:OpenRouterVideo,body:VideoBody,duration:number,resolution:string,ratio:string) {
  return {model:model.id,prompt:body.prompt,duration,resolution,aspect_ratio:ratio,...(model.audio?{generate_audio:body.generateAudio??false}:{}),
    provider:{only:[model.provider],data_collection:'deny'}};
}
export async function submitOpenRouterVideo(userId:string,isAdmin:boolean,config:Record<string,unknown>,body:VideoBody) {
  assertStorageConfigured();
  // Pilot starts text-only. Reference prices aren't uniformly attributable and
  // expiring signed image URLs complicate replay of an ambiguous async request.
  if(body.firstFrameAssetId) throw new HttpError(400,'OpenRouter video reference inputs are not enabled in this release');
  const policy=await mediaChargePolicy(config);
  const requested=body.model??'auto';
  const models=(await openRouterVideos(userId,undefined,requested==='auto'?configuredMediaIds(config):[requested])).filter(m=>allowedMediaModel(m.id,config));
  const limit=Math.min(30,Number(config.max_duration_seconds??30));
  if(!Number.isSafeInteger(limit)||limit<1)throw new HttpError(503,'Video duration policy invalid');
  const candidates=models.flatMap(m=>{
    if(requested!=='auto'&&requested!==m.id)return [];
    const duration=body.duration??m.durations[0], resolution=body.resolution??m.resolutions[0], ratio=body.aspectRatio??m.ratios[0];
    if(!m.durations.includes(duration)||duration>limit||!m.resolutions.includes(resolution)||!m.ratios.includes(ratio)||(body.generateAudio&&!m.audio))return [];
    try{
      const quote=requireMediaQuote(videoUsd(m.id,m.skus,duration,resolution,!!body.generateAudio,0),policy);
      return [{m,duration,resolution,ratio,quote}];
    }catch{return []}
  }).sort((a,b)=>a.quote.expectedUsd-b.quote.expectedUsd);
  const chosen=candidates[0]; if(!chosen)throw new HttpError(400,'No enabled OpenRouter video model has verified pricing for these options');
  const {m,duration,resolution,ratio,quote}=chosen;
  if(body.maxCredits===undefined||quote.reservedCredits>body.maxCredits)throw new HttpError(409,"Video price changed or request has no confirmed quote. Refresh the model catalogue.","media_quote_changed");
  const db=adminClient();
  const max=Math.min(2,Math.max(1,Number(config.max_concurrent_jobs??1)));
  const count=await db.from('video_jobs').select('id',{count:'exact',head:true}).eq('user_id',userId).in('status',['queued','submitted','processing','downloading','storing']);
  if(count.error)throw count.error;if((count.count??0)>=max)throw new HttpError(429,'Too many active video jobs');
  const id=randomUUID(), reserved=isAdmin?0:quote.reservedCredits;
  const reservation=await db.schema('wallet').rpc('reserve_generation',{p_id:id,p_user:userId,p_key:body.requestId,p_kind:'video',p_amount:reserved,p_app:'online'});
  if(reservation.error){if(reservation.error.message.includes('insufficient_credits'))throw new HttpError(402,'Not enough available credits. This video reserves up to '+quote.reservedCredits+' credits.','out_of_credits');throw reservation.error}
  const r=object(reservation.data);
  if(r.duplicate) {
    const existing=await db.from('video_jobs').select('id,status,model,prompt,config,created_at').eq('user_id',userId).eq('generation_request_id',r.id).maybeSingle();
    if(!existing.data)throw new HttpError(409,'This video request is already in progress');
    return json({job:existing.data,duplicate:true},{headers:{'Cache-Control':'private, no-store'}});
  }
  if(r.id!==id||r.status!=='reserved')throw new HttpError(503,'Wallet reservation unavailable');
  const payload=buildVideoProviderBody(m,body,duration,resolution,ratio);
  const jobConfig={provider:'openrouter',workflow:'v1/videos',duration,aspect_ratio:ratio,resolution,generate_audio:!!body.generateAudio,quote,payload,idempotency_key:id};
  const added=await db.from('video_jobs').insert({id,user_id:userId,request_key:body.requestId,generation_request_id:id,provider_job_id:'pending:'+id,model:m.id,prompt:body.prompt,config:jobConfig,status:'queued',credits_reserved:reserved}).select('id,status,model,prompt,config,created_at').single();
  if(added.error){await db.schema('wallet').rpc('release_generation',{p_id:id,p_user:userId,p_cancelled:false});throw added.error}
  // Fail closed until the shared database's bounded reservation protection has
  // been deployed. This prevents every provider call on a stale DB.
  if(!await heartbeatVideo(id,userId))throw new HttpError(503,'Video reservation is no longer active');
  return submitPendingVideo(added.data,userId,true);
}
export async function submitPendingVideo(job:Record<string,unknown>,userId:string,initial=false) {
  const db=adminClient(), id=String(job.id), config=object(job.config);
  // exact same idempotency key and exact payload; never retry beyond 24h.
  if(config.provider!=='openrouter'||config.idempotency_key!==id||Date.now()-Date.parse(String(job.created_at))>=24*3600000)
    throw new HttpError(409,'Video submission requires reconciliation');
  const quoteMicros=Math.ceil(Number(object(config.quote).maxUsd)*1e6-1e-8);
  if(!Number.isSafeInteger(quoteMicros)||quoteMicros<=0)throw new HttpError(503,'Missing immutable video price quote');
  let response:Response;
  try{response=await openRouterMediaFetch({userId,reservationId:id,path:'/v1/videos?ilm_idempotency='+id+'&ilm_media_quote_micros='+quoteMicros,method:'POST',body:config.payload,signal:AbortSignal.timeout(45000)})}
  catch{return json({job,status:'queued',duplicate:true},{status:202,headers:{'Cache-Control':'private, no-store'}})}
  if(!response.ok) {
    // 409 and 5xx may hide accepted jobs: leave the protected hold in place.
    if(initial&&[400,401,402,403,404,413,422,429].includes(response.status)){
      const rejection=await mediaRejection(response,'video');
      console.warn('[openrouter-media-rejected]',{id,kind:'video',providerStatus:rejection.status,reason:rejection.code,...rejection.keyDiagnostic});
      const failed=await db.rpc('fail_video_job',{p_job:id,p_user:userId,p_status:'failed',p_error:rejection.code+' ('+rejection.status+')'});
      if(failed.error)throw failed.error;
      throw rejection.error;
    }
    return json({job,status:'queued',duplicate:true},{status:202,headers:{'Cache-Control':'private, no-store'}});
  }
  const submitted=object(await response.json().catch(()=>null));
  if(!validJobId(submitted.id))return json({job,status:'queued',duplicate:true},{status:202,headers:{'Cache-Control':'private, no-store'}});
  // Use the fixed OpenRouter origin used by the Worker; never send the key to
  // a returned arbitrary hostname or allow callers to supply upstream URLs.
  if(typeof submitted.polling_url==='string'&&submitted.polling_url!=='https://openrouter.ai/api/v1/videos/'+submitted.id)throw new HttpError(503,'Unexpected video polling origin; reconciliation required');
  const updated=await db.from('video_jobs').update({provider_job_id:submitted.id,status:'submitted',updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).eq('status','queued').select('id,status,model,prompt,config,created_at').maybeSingle();
  if(updated.error)throw updated.error;
  return json({job:updated.data??job,duplicate:false},{status:202,headers:{'Cache-Control':'private, no-store'}});
}
export function openRouterVideoUsage(job:Record<string,unknown>,usage:unknown) {
  const cfg=object(job.config),u=object(usage);
  const quote=cfg.quote as MediaQuote;
  if(!quote||!quote.policy||!Number.isSafeInteger(quote.reservedCredits))throw new HttpError(503,'Missing immutable video price quote');
  if(u.is_byok===true)throw new HttpError(503,"BYOK video provider cost cannot be reconciled");
  const actual=actualMediaCharge(u.cost,quote);
  const reserved=Number(job.credits_reserved);
  if(!Number.isSafeInteger(reserved)||reserved<0||reserved!==0&&actual.credits>reserved)throw new HttpError(503,'Video wallet reconciliation required');
  return {charge:reserved===0?0:actual.credits,costUsd:actual.usd,multiplier:quote.policy.multiplier,usage:u};
}
