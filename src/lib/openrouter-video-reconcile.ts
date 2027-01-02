import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { HttpError } from '@/lib/http';
import { deleteObject } from '@/lib/storage/b2';
import { transferOpenRouterVideo } from './openrouter-direct-transfer';
import { orMediaJson } from '@/lib/openrouter-media';
import { heartbeatVideo, openRouterVideoJobId, openRouterVideoUsage, submitPendingVideo } from './openrouter-video-job';

const TERMINAL=new Set(['ready','failed','cancelled','expired']);
const asObject=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
export async function reconcileOpenRouterVideo(job:Record<string,unknown>) {
  const id=String(job.id),userId=String(job.user_id),db=adminClient();
  const fresh=async()=>{const r=await db.from('video_jobs').select('*').eq('id',id).eq('user_id',userId).single();if(r.error)throw r.error;return r.data as Record<string,unknown>};
  if(TERMINAL.has(String(job.status)))return job;
  // An inactive or capped hold must never launch another paid request.
  if(!await heartbeatVideo(id,userId))return fresh();
  const lastPoll=job.last_polled_at?Date.parse(String(job.last_polled_at)):0;
  if(String(job.provider_job_id).startsWith('pending:')){
    if(Date.now()-lastPoll<30_000)return job;
    await db.from('video_jobs').update({last_polled_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).eq('status','queued');
    await submitPendingVideo(job,userId);
    return fresh();
  }
  if(!openRouterVideoJobId(job.provider_job_id))throw new HttpError(503,'Invalid provider job ID; reconciliation required');
  if(job.status!=='storing'&&Date.now()-lastPoll<15_000)return job;
  const provider=await orMediaJson(userId,'/v1/videos/'+job.provider_job_id,'GET',undefined,45000);
  if(provider.id!==job.provider_job_id)throw new HttpError(502,'Provider job response did not match');
  const status=String(provider.status);
  if(['failed','cancelled','expired'].includes(status)){
    const result=await db.rpc('fail_video_job',{p_job:id,p_user:userId,p_status:status,p_error:'OpenRouter video '+status+'; provider may have billed moderation or unavailable output. Check provider usage.'});
    if(result.error)throw result.error;
    return fresh();
  }
  if(status!=='completed'){
    if(!['queued','pending','in_progress','submitted','processing'].includes(status))throw new HttpError(502,'Unexpected OpenRouter video status');
    const r=await db.from('video_jobs').update({status:'processing',last_polled_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).in('status',['submitted','processing']);
    if(r.error)throw r.error;
    return fresh();
  }
  // Persist actual provider cost before attempting storage; reconciliation must
  // be possible for output failures. Never record a guessed zero provider cost.
  const received=asObject(provider.usage);
  const captured=await db.from('video_jobs').update({provider_usage:received,last_polled_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).in('status',['submitted','processing','downloading','storing']);
  if(captured.error)throw captured.error;
  const actual=openRouterVideoUsage(job,received);
  const complete=async(assetId:string)=>{
    const result=await db.rpc('complete_video_job',{p_job:id,p_user:userId,p_asset:assetId,p_charge:actual.charge,p_usage:{
      model:job.model,provider:'openrouter-video-api',prompt_tokens:0,completion_tokens:0,cost_usd:actual.costUsd,provider_usage:actual.usage,model_tier:'media',credit_multiplier:actual.multiplier,usage_details:{mediaKind:'video',duration:asObject(job.config).duration,resolution:asObject(job.config).resolution,audio:asObject(job.config).generate_audio},
      latency_ms:Math.max(0,Date.now()-Date.parse(String(job.created_at))),
    },p_result:{provider:'openrouter',providerJobId:job.provider_job_id,actualCostUsd:actual.costUsd}});
    if(result.error)throw result.error;
    return fresh();
  };
  if(job.status==='storing'&&typeof job.media_asset_id==='string')return complete(job.media_asset_id);
  // A timed-out downloading worker can be recovered only after the lease
  // interval; a short simultaneous client poll never starts another download.
  const existing=await db.from('media_assets').select('id').eq('user_id',userId).eq('kind','video').eq('status','pending').contains('meta',{video_job_id:id,provider:'openrouter'}).limit(2);
  if(existing.error)throw existing.error;
  if((existing.data??[]).length>1)throw new HttpError(503,'Multiple pending outputs require reconciliation');
  if(existing.data?.length===1){
    const assetId=existing.data[0].id;
    const linked=await db.from('video_jobs').update({status:'storing',media_asset_id:assetId,updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).in('status',['downloading','processing','submitted']).select('id').maybeSingle();
    if(linked.error)throw linked.error;
    if(linked.data)return complete(assetId);
    return fresh();
  }
  let claimQuery=db.from('video_jobs').update({status:'downloading',updated_at:new Date().toISOString(),last_polled_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId);
  if(job.status==='downloading'){
    // 4-minute transfer timeout plus recovery margin. Concurrent stale claims
    // use a CAS on updated_at, so only one worker can restart the transfer.
    if(Date.now()-Date.parse(String(job.updated_at))<5*60000)return fresh();
    claimQuery=claimQuery.eq('status','downloading').eq('updated_at',job.updated_at);
  }else claimQuery=claimQuery.in('status',['submitted','processing']);
  const claimed=await claimQuery.select('id').maybeSingle();
  if(claimed.error)throw claimed.error;
  if(!claimed.data)return fresh();
  let phase:'transfer'|'insert'|'link'|'settle'='transfer';
  try {
    const content='https://openrouter.ai/api/v1/videos/'+job.provider_job_id+'/content?index=0';
    if(!Array.isArray(provider.unsigned_urls)||!provider.unsigned_urls.includes(content))throw new HttpError(502,'Provider returned no trusted video content','media_source_invalid');
    const downloaded=await transferOpenRouterVideo(userId,content,150*1024*1024);
    phase='insert';
    const inserted=await db.from('media_assets').insert({user_id:userId,kind:'video',storage_key:downloaded.storageKey,mime:downloaded.mime,size_bytes:downloaded.sizeBytes,prompt:job.prompt,model:job.model,status:'pending',meta:{video_job_id:id,provider:'openrouter',provider_job_id:job.provider_job_id,provider_usage:received}}).select('id').single();
    if(inserted.error)throw inserted.error; // write outcome could be uncertain
    phase='link';
    const stored=await db.from('video_jobs').update({status:'storing',media_asset_id:inserted.data.id,updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).eq('status','downloading').select('id').maybeSingle();
    if(stored.error)throw stored.error;
    if(!stored.data){await db.from('media_assets').delete().eq('id',inserted.data.id).eq('user_id',userId);await deleteObject(downloaded.storageKey).catch(()=>undefined);return fresh()}
    phase='settle';
    return await complete(inserted.data.id);
  }catch(error){
    // Keep evidence and retry transfer, not generation. The bounded hold stays
    // protected until definitive provider outcome or reconciliation deadline.
    const safeCodes=['media_source_invalid','media_source_failed','media_source_length_invalid','media_source_too_large','media_source_signature_invalid','media_source_incomplete','media_storage_invalid','media_storage_failed','media_storage_mismatch','media_transfer_source_failed','media_transfer_spool_failed','media_transfer_sign_failed','media_transfer_upload_failed','media_transfer_head_failed'] as const;
    const reason=error instanceof HttpError?safeCodes.find(code=>code===error.code):undefined;
    const diagnostic=reason??('media_video_'+phase+'_failed');
    console.warn('[openrouter-video-reconcile]',{id,reason:diagnostic});
    await db.from('video_jobs').update({status:'processing',error:'Video storage/settlement requires retry ('+diagnostic+')',updated_at:new Date().toISOString()}).eq('id',id).eq('user_id',userId).eq('status','downloading');
    throw error;
  }
}
