import 'server-only';
import { randomUUID } from 'crypto';
import { adminClient } from '@/lib/supabase/admin';
import { HttpError, json } from '@/lib/http';
import { signedDownloadUrl, putObject, assertStorageConfigured } from '@/lib/storage/b2';
import { validateAttachments } from '@/lib/attachments';
import { reserveGeneration, releaseGeneration } from '@/lib/generations';
import { allowedMediaModel, imageOptions, safeRange, openRouterImages, mediaChargePolicy, providerPolicy, requireMediaQuote } from './openrouter-media';
import { actualMediaCharge, imageUsd } from './openrouter-media-pricing';
import { openRouterMediaFetch } from './openrouter-direct';
import { mediaRejection, safeImageRequestOptions } from './media-diagnostics';

type ImageBody={requestId:string;maxCredits?:number;prompt:string;negativePrompt?:string;model?:string;aspectRatio?:string;resolution?:string;quality?:string;outputFormat?:string;background?:string;count:number;referenceAssetIds:string[]};
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const MAX_IMAGE_BYTES=20*1024*1024;
// Accept only verified supported file signatures, not a declared MIME blindly.
function decodeImage(value:Record<string,unknown>) {
  if(typeof value.b64_json!=='string'||value.b64_json.length>Math.ceil(MAX_IMAGE_BYTES*4/3)+4||!(/^[A-Za-z0-9+/]+={0,2}$/).test(value.b64_json))throw new HttpError(502,'Generated image data is invalid');
  const bytes=Buffer.from(value.b64_json,'base64');
  if(bytes.length<16||bytes.length>MAX_IMAGE_BYTES)throw new HttpError(502,'Generated image size is invalid');
  const signature=bytes.subarray(0,16);
  const mime=signature.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':
    signature[0]===255&&signature[1]===216&&signature[2]===255?'image/jpeg':
    signature.subarray(0,4).toString()==='RIFF'&&signature.subarray(8,12).toString()==='WEBP'?'image/webp':null;
  if(!mime)throw new HttpError(502,'Generated image format is invalid');
  return {bytes,mime,ext:mime==='image/jpeg'?'jpg':mime.split('/')[1]};
}
async function boundedJson(response:Response, maxBytes:number) {
  const reader=response.body?.getReader();if(!reader)throw new HttpError(502,'Empty image response');
  const chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>maxBytes)throw new HttpError(502,'Image response exceeds safe size');chunks.push(next.value)}
    return JSON.parse(Buffer.concat(chunks,size).toString('utf8')) as Record<string,unknown>;
  } finally {await reader.cancel().catch(()=>undefined);reader.releaseLock()}
}
export async function generateOpenRouterImage(userId:string,isAdmin:boolean,config:Record<string,unknown>,body:ImageBody) {
  assertStorageConfigured();
  // Limit the initial release to one image per paid request, even if an endpoint
  // offers batches; this bounds memory and reconciliation exposure.
  if(body.count!==1)throw new HttpError(400,'OpenRouter currently supports one image per request');
  const modelId=body.model??String(config.default_model??'');
  if(!allowedMediaModel(modelId,config))throw new HttpError(403,'This OpenRouter image model is not enabled');
  const model=(await openRouterImages(userId,undefined,[modelId])).find(m=>m.id===modelId);
  if(!model)throw new HttpError(503,'Approved image model is temporarily unavailable');
  const resolution=body.resolution??imageOptions(model,'resolution')[0];
  const options:Record<string,string|undefined>={aspect_ratio:body.aspectRatio,resolution,quality:body.quality,output_format:body.outputFormat,background:body.background};
  for(const [key,value] of Object.entries(options)){
    if(value!==undefined&&!imageOptions(model,key).includes(value))throw new HttpError(400,'Unsupported OpenRouter image option: '+key);
  }
  const referenceRange=safeRange(model,'input_references');
  if(body.referenceAssetIds.length&&(!referenceRange||body.referenceAssetIds.length>referenceRange.max))throw new HttpError(400,'This image model does not support these references');
  const refs=await validateAttachments(body.referenceAssetIds,userId);
  if(refs.some(r=>r.kind!=='image'||!r.mime?.startsWith('image/')))throw new HttpError(400,'Reference must be an owned image');
  const db=adminClient();
  const rows=body.referenceAssetIds.length?await db.from('media_assets').select('id,storage_key').in('id',body.referenceAssetIds).eq('user_id',userId).eq('status','ready'):{data:[],error:null};
  if(rows.error||rows.data?.length!==body.referenceAssetIds.length)throw new HttpError(404,'Reference image is unavailable');
  const references=await Promise.all((rows.data??[]).map(async r=>({image_url:await signedDownloadUrl(r.storage_key,300)})));
  const policy=await mediaChargePolicy(config);
  let expectedUsd:number;
  try{expectedUsd=imageUsd(model.pricing,1,references.length,resolution)}catch{throw new HttpError(400,'This image option has no verified price')}
  const quote=requireMediaQuote(expectedUsd,policy);
  if(body.maxCredits===undefined||quote.reservedCredits>body.maxCredits)throw new HttpError(409,"Image price changed or request has no confirmed quote. Refresh the model catalogue.", "media_quote_changed");
  const requestOptions=safeImageRequestOptions(model.provider,options,references.length);
  const id=await reserveGeneration({userId,isAdmin,kind:'image',key:body.requestId,maxCredits:quote.reservedCredits});
  const mark=async(details:Record<string,unknown>)=>{
    const r=await db.schema('wallet').from('generation_requests').update({result:{provider:'openrouter',model:model.id,quote,requestOptions,...details}}).eq('id',id).eq('user_id',userId).eq('status','reserved').select('id').maybeSingle();
    if(r.error||!r.data)throw new HttpError(503,'Image reservation is no longer active');
  };
  try{
    const active=await db.rpc('assert_image_generation_active',{p_id:id,p_user:userId});
    if(active.error||object(active.data).active!==true)throw new HttpError(503,'Shared image settlement migration is not configured');
    await mark({mediaStatus:'submitting'});
  }catch(error){await releaseGeneration(id,userId);throw error}
  const started=Date.now();
  // Dedicated server-side transport sees the provider key. No paid fallback; no automatic
  // resubmit after a timeout or ambiguous upstream error.
  const input={model:model.id,prompt:body.prompt+(body.negativePrompt?'\nAvoid: '+body.negativePrompt:''),n:1,...Object.fromEntries(Object.entries(options).filter(([,v])=>v!==undefined)), ...(references.length?{input_references:references.map(r=>({type:'image_url',image_url:{url:r.image_url}}))}:{}), provider:providerPolicy(model)};
  let response:Response;
  try{response=await openRouterMediaFetch({userId,reservationId:id,path:'/v1/images?ilm_media_quote_micros='+Math.ceil(quote.maxUsd*1e6-1e-8),method:'POST',body:input,signal:AbortSignal.timeout(180000)})}
  catch{await mark({mediaStatus:'reconciliation_required',reason:'submit_unknown'});throw new HttpError(503,'Image provider result is uncertain; do not retry this request. Contact support.')}
  if(!response.ok){
    if([400,401,402,403,404,405,413,415,422,429].includes(response.status)){
      const rejection=await mediaRejection(response,'image');
      console.warn('[openrouter-media-rejected]',{id,kind:'image',providerStatus:rejection.status,reason:rejection.code,...rejection.keyDiagnostic,...rejection.parameterDiagnostic});
      try{await mark({mediaStatus:'rejected',reason:rejection.code,providerStatus:rejection.status,...rejection.keyDiagnostic,...rejection.parameterDiagnostic})}
      finally{await releaseGeneration(id,userId)}
      throw rejection.error;
    }
    await mark({mediaStatus:'reconciliation_required',reason:'submit_unknown',providerStatus:response.status});
    console.warn('[openrouter-media-uncertain]',{id,kind:'image',providerStatus:response.status});
    throw new HttpError(503,'Image provider result is uncertain; do not retry this request. Contact support.','media_reconcile');
  }
  try{
    const result=await boundedJson(response,28*1024*1024);
    const usage=object(result.usage);
    // Persist cost evidence before further processing: failure to publish after a
    // successful provider generation must not be mistaken for a free provider call.
    await mark({mediaStatus:'provider_completed',providerUsage:usage,generationId:typeof result.id==='string'?result.id:null});
    if(usage.is_byok===true)throw new HttpError(503,"BYOK provider cost cannot be reconciled");
    const charge=actualMediaCharge(usage.cost,quote);
    const data=Array.isArray(result.data)?result.data:[];
    if(data.length!==1)throw new HttpError(502,'Unexpected image count from provider');
    const image=decodeImage(object(data[0]));
    const key='generated/'+userId+'/image/'+randomUUID()+'.'+image.ext;
    await putObject(key,image.bytes,image.mime);
    // Keep asset private/pending until the independent shared wallet settles.
    const inserted=await db.from('media_assets').insert({user_id:userId,kind:'image',storage_key:key,mime:image.mime,size_bytes:image.bytes.length,prompt:body.prompt,model:model.id,status:'pending',meta:{request_id:id,provider:'openrouter',provider_usage:usage}}).select('id,kind,mime,size_bytes,storage_key,created_at').single();
    if(inserted.error)throw inserted.error;
    await mark({mediaStatus:'storing',providerUsage:usage,assetId:inserted.data.id});
    const creditsCharged=isAdmin?0:charge.credits;
    // Shared Study migration must atomically debit and publish the exact owned
    // pending asset, so library cannot expose it before settlement.
    const settled=await db.rpc('complete_image_generation',{p_id:id,p_user:userId,p_asset:inserted.data.id,p_charge:creditsCharged,p_usage:{model:model.id,provider:'openrouter-image-api',cost_usd:charge.usd,prompt_tokens:0,completion_tokens:0,latency_ms:Date.now()-started,provider_usage:usage,usage_details:{mediaKind:'image',count:1,resolution},model_tier:'media',credit_multiplier:policy.multiplier},p_result:{provider:'openrouter',assetId:inserted.data.id,creditsCharged}});
    if(settled.error)throw settled.error;
    if(object(object(settled.data).result).assetId!==inserted.data.id)throw new HttpError(409,'Image settlement belongs to another output');
    const asset=inserted.data;
    return json({assets:[{id:asset.id,kind:asset.kind,mime:asset.mime,sizeBytes:asset.size_bytes,createdAt:asset.created_at,url:await signedDownloadUrl(asset.storage_key,300)}],model:model.id,creditsCharged,usage:{provider:'openrouter',costUsd:charge.usd}},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){
    // Paid generation may have completed. Do not delete a possibly published
    // file or release an ambiguous hold. Existing request remains auditable.
    console.error('[openrouter-image-reconcile]',{id,reason:error instanceof Error?error.name:'unknown'});
    throw new HttpError(503,'Image result requires reconciliation. No automatic retry was sent.','media_reconcile');
  }
}
