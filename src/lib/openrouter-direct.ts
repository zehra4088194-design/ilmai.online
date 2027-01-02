import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { HttpError } from '@/lib/http';
import { openRouterDirectCatalogue } from './openrouter-direct-catalogue';

const API='https://openrouter.ai/api/v1';
const CAP_USD=2;
const MAX_BODY=4*1024*1024;
const MODEL_ID='[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._-]*';
const endpoint=new RegExp('^/(?:images/)?models/'+MODEL_ID+'/endpoints$');
const VIDEO_ID='gen-vid-[A-Za-z0-9_-]{1,180}';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Reason='ready'|'media_key_missing'|'media_key_matches_chat'|'worker_cap_invalid'|'provider_unreachable'|'media_key_format_invalid'|'media_request_aborted'|'provider_fetch_timeout'|'provider_fetch_aborted'|'provider_fetch_type_error'|'provider_redirect_rejected'|'provider_auth_failed'|'provider_http_error'|'provider_response_invalid'|'provider_management_key'|'provider_limit_missing'|'provider_limit_above_cap'|'provider_reset_not_daily'|'provider_remaining_invalid'|'provider_budget_exhausted';
type Health={ready:boolean;reason:Reason;workerLimitUsd:number|null;providerLimitUsd:number|null;providerRemainingUsd:number|null;providerReset:'daily'|'weekly'|'monthly'|'none'|'unknown';providerStatus:number|null};
type Input={userId:string;path:string;method?:'GET'|'POST';body?:unknown;signal?:AbortSignal;reservationId?:string};
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
function keyState():{key:string;reason:Reason|null;cap:number|null}{
 const key=process.env.OPENROUTER_MEDIA_API_KEY??'';
 // Exact app-wide $2 ceiling. No chat-key fallback, no user-provided credentials.
 const cap=Number(process.env.OPENROUTER_MEDIA_KEY_CAP_USD)===CAP_USD?CAP_USD:null;
 const chat=process.env.OPENROUTER_API_KEY;
 if(!key)return {key,reason:'media_key_missing',cap};
 if(chat&&key===chat)return {key,reason:'media_key_matches_chat',cap};
 if(/[^\x21-\x7e]/.test(key))return {key,reason:'media_key_format_invalid',cap};
 if(cap===null)return {key,reason:'worker_cap_invalid',cap};
 return {key,reason:null,cap};
}
async function boundedJson(response:Response,maxBytes:number):Promise<unknown>{
 const reader=response.body?.getReader();if(!reader)return null;
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const v=await reader.read();if(v.done)break;size+=v.value.byteLength;if(size>maxBytes)return null;chunks.push(v.value)}
 return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{return null}
 finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
}
function headers(key:string,idem?:string){return {Authorization:'Bearer '+key,'HTTP-Referer':'https://ilmai.online','X-Title':'Ilm AI','Content-Type':'application/json',...(idem?{'Idempotency-Key':idem}:{})}}
function fixedFetch(path:string,key:string,init:RequestInit={}){
 // Only internal, enumerated paths reach this primitive. Never follow a redirect
 // with the provider credential, or copy arbitrary caller headers.
 return fetch(API+path,{...init,redirect:'manual',headers:headers(key),cache:'no-store'});
}
function reject(reason:Reason,providerStatus:number|null=null){return Response.json({error:'Media key needs an approved daily spending limit',reason,providerStatus},{status:403})}
export async function directMediaKeyHealth(signal?:AbortSignal):Promise<Health>{
 const state=keyState();const result:Health={ready:false,reason:'media_key_missing',workerLimitUsd:state.cap,providerLimitUsd:null,providerRemainingUsd:null,providerReset:'unknown',providerStatus:null};
 const fail=(reason:Reason)=>({...result,reason});
 if(state.reason)return fail(state.reason);
 if(signal?.aborted)return fail('media_request_aborted');
 let timeout:AbortSignal|undefined;let check:Response;
 try{timeout=AbortSignal.timeout(10000);check=await fixedFetch('/key',state.key,{method:'GET',signal:timeout})}
 catch(error){if(signal?.aborted)return fail('media_request_aborted');const name=error instanceof Error?error.name:'';
 if(timeout?.aborted||name==='TimeoutError')return fail('provider_fetch_timeout');if(name==='AbortError')return fail('provider_fetch_aborted');if(name==='TypeError')return fail('provider_fetch_type_error');return fail('provider_unreachable')}
 result.providerStatus=check.status;
 if(signal?.aborted){await check.body?.cancel().catch(()=>undefined);return fail('media_request_aborted')}
 if(check.status>=300&&check.status<400){await check.body?.cancel().catch(()=>undefined);return fail('provider_redirect_rejected')}
 if(!check.ok){await check.body?.cancel().catch(()=>undefined);return fail(check.status===401?'provider_auth_failed':'provider_http_error')}
 const data=object(object(await boundedJson(check,128*1024)).data);
 if(signal?.aborted)return fail('media_request_aborted');if(timeout?.aborted)return fail('provider_fetch_timeout');
 if(!Object.keys(data).length)return fail('provider_response_invalid');
 if(data.is_management_key===true)return fail('provider_management_key');
 if(data.is_management_key!==undefined&&typeof data.is_management_key!=='boolean')return fail('provider_response_invalid');
 const limit=data.limit,remaining=data.limit_remaining,reset=data.limit_reset;
 result.providerReset=reset===null?'none':reset==='daily'||reset==='weekly'||reset==='monthly'?reset:'unknown';
 if(typeof limit==='number'&&Number.isFinite(limit)&&limit>0&&limit<=1000000)result.providerLimitUsd=limit;
 if(typeof remaining==='number'&&Number.isFinite(remaining)&&remaining>=0&&remaining<=1000000)result.providerRemainingUsd=remaining;
 if(limit===null||limit===0)return fail('provider_limit_missing');
 if(typeof limit!=='number'||!Number.isFinite(limit)||limit<0)return fail('provider_response_invalid');
 if(limit>CAP_USD)return fail('provider_limit_above_cap');
 if(result.providerReset==='unknown')return fail('provider_response_invalid');
 if(result.providerReset!=='daily')return fail('provider_reset_not_daily');
 if(typeof remaining!=='number'||!Number.isFinite(remaining)||remaining<0||remaining>limit)return fail('provider_remaining_invalid');
 if(remaining===0)return fail('provider_budget_exhausted');
 return {...result,ready:true,reason:'ready'};
}
function metadataPath(path:string){return path==='/images/models'||path==='/videos/models'||endpoint.test(path)}
async function metadataGet(path:string,signal?:AbortSignal){
 if(!metadataPath(path))throw new HttpError(400,'Invalid OpenRouter metadata path');
 const state=keyState();if(state.reason)throw new HttpError(503,'Dedicated OpenRouter media configuration unavailable','media_provider_key_unavailable');
 try{return await fixedFetch(path,state.key,{method:'GET',signal:signal??AbortSignal.timeout(10000)})}catch{throw new HttpError(503,'OpenRouter media metadata unavailable','openrouter_media_catalogue_unavailable')}
}
async function admit(userId:string,reservationId:string,requested:number,limit:number,remaining:number){
 try{
  const r=await adminClient().schema('wallet').rpc('admit_direct_media_attempt',{p_user:userId,p_request:reservationId,p_requested_micros:requested,p_limit_micros:limit,p_remaining_micros:remaining});
  return !r.error&&r.data===true;
 }catch{return false}
}
function invalid(){return Response.json({error:'Invalid OpenRouter media route'},{status:400})}
/** Dedicated server-side transport only. Chat/Groq/Gemini stay on their existing
 * Worker contract. No paid request can occur without the checked wallet reservation
 * and a successful shared atomic admission. */
export async function openRouterMediaFetch(input:Input):Promise<Response>{
 const method=input.method??'POST';
 // Reject absolute/encoded/smuggled paths before any network or DB action.
 if(!input.path.startsWith('/')||input.path.startsWith('//')||/[\\#%]/.test(input.path.split('?')[0]))return invalid();
 const url=new URL(input.path,'https://ilmai.invalid');
 if(url.origin!=='https://ilmai.invalid'||url.hash||url.pathname!==input.path.split('?')[0])return invalid();
 const path=url.pathname,q=url.searchParams;
 if(method==='GET'){
  if(path==='/providers/media-health'&&!url.search)return Response.json(await directMediaKeyHealth(input.signal),{headers:{'Cache-Control':'no-store'}});
  if(path==='/providers/media-catalogue'){
   if([...q.keys()].length!==2||q.getAll('mode').length!==1||q.getAll('reviewed').length!==1)return invalid();
   const mode=q.get('mode'),reviewed=q.get('reviewed');if((mode!=='image'&&mode!=='video')||!reviewed)return invalid();
   const data=await openRouterDirectCatalogue(mode,reviewed.split(','),metadataGet);
   return Response.json(data,{headers:{'Cache-Control':'no-store'}});
  }
  let upstream:string|undefined;
  if(!url.search&&(path.startsWith('/v1/')||path.startsWith('/openrouter/'))){
   const p=path.startsWith('/v1/')?path.slice(3):path.slice('/openrouter'.length);
   if(metadataPath(p)){
    const r=await metadataGet(p,input.signal);if(!r.ok)return r;
    const payload=await boundedJson(r,p.endsWith('/endpoints')?128*1024:2*1024*1024);
    return payload===null?Response.json({error:'Invalid media catalogue response'},{status:502}):Response.json(payload);
   }
   if(new RegExp('^/videos/'+VIDEO_ID+'$').test(p))upstream=p;
  }
  if(new RegExp('^/v1/videos/'+VIDEO_ID+'/content$').test(path)&&url.search==='?index=0')upstream=path.slice(3)+url.search;
  if(!upstream)return invalid();
  const state=keyState();if(state.reason)return reject(state.reason);
  try{return await fixedFetch(upstream,state.key,{method:'GET',signal:input.signal??AbortSignal.timeout(45000)})}catch{throw new HttpError(503,'OpenRouter media read unavailable','openrouter_media_error')}
 }
 if(method!=='POST'||!['/v1/images','/v1/videos'].includes(path)||!uuid.test(input.userId)||!input.reservationId||!uuid.test(input.reservationId))return invalid();
 const isVideo=path==='/v1/videos',quote=q.get('ilm_media_quote_micros'),idem=q.get('ilm_idempotency');
 if([...q.keys()].length!==(isVideo?2:1)||q.getAll('ilm_media_quote_micros').length!==1||!quote||!/^\d{1,7}$/.test(quote)||Number(quote)<=0||Number(quote)>2000000||
 (isVideo?(q.getAll('ilm_idempotency').length!==1||idem!==input.reservationId):idem!==null))return invalid();
 const body=JSON.stringify(input.body);if(typeof body!=='string'||Buffer.byteLength(body)>MAX_BODY)return invalid();
 if(input.signal?.aborted)return reject('media_request_aborted');
 const before=keyState();if(before.reason)return reject(before.reason);
 const health=await directMediaKeyHealth(input.signal);
 if(!health.ready||health.providerLimitUsd===null||health.providerRemainingUsd===null)return reject(health.reason,health.providerStatus);
 if(input.signal?.aborted)return reject('media_request_aborted');
 const requested=Number(quote),limit=Math.floor(health.providerLimitUsd*1e6),remaining=Math.floor(Math.min(health.providerRemainingUsd,health.providerLimitUsd)*1e6);
 if(requested>remaining||!await admit(input.userId,input.reservationId,requested,limit,remaining))
  return Response.json({error:'Media budget unavailable or exhausted'},{status:403});
 if(input.signal?.aborted)return reject('media_request_aborted');
 // Revalidate config before sending. Never retry or use chat credentials.
 const state=keyState();if(state.reason)return reject(state.reason);
 if(state.key!==before.key)return reject('media_key_format_invalid');
 return fetch(API+path.slice(3),{method:'POST',redirect:'manual',headers:headers(state.key,isVideo?idem??undefined:undefined),body,signal:input.signal??AbortSignal.timeout(180000),cache:'no-store'});
}
