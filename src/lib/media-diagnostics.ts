import 'server-only';
import { HttpError } from './http';
import { openRouterMediaFetch } from './openrouter-direct';

/** No upstream message, signed URL, request headers, prompts or keys leave this
 * boundary. Only bounded, enumerated classifications and numeric status are used. */
export async function mediaRejection(response:Response, kind:'image'|'video') {
  let value:unknown;
  const reader=response.body?.getReader();
  if(reader){
    const chunks:Uint8Array[]=[];let bytes=0;
    try{
      for(;;){const next=await reader.read();if(next.done)break;
        bytes+=next.value.byteLength;if(bytes>16*1024)throw new Error('oversize');
        chunks.push(next.value);
      }
      value=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
    }catch{/* malformed or oversized provider errors remain generic */}
    finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
  }
  const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
  const root=object(value), err=object(root.error), meta=object(err.metadata);
  const exact=typeof root.error==='string'?root.error:'';
  const status=response.status;
  let code='media_provider_rejected', message='OpenRouter rejected this '+kind+' request. No credits were charged.', http=400;
  if(exact==='Media key needs an approved daily spending limit'){code='media_key_daily_limit_unverified';message='Media provider key or its approved daily spending limit is unavailable. Ask the administrator to check the dedicated media key. No credits were charged.';http=403}
  else if(exact==='Media budget exhausted'||exact==='Media budget unavailable or exhausted'||meta.limit_source==='openrouter_key_limit'){code='media_provider_budget_exhausted';message='The media provider spending limit is reached or unavailable. No credits were charged.';http=403}
  else if(meta.limit_source==='openrouter_credits'){code='media_provider_balance';message='The media provider account cannot cover this request. No credits were charged.';http=403}
  else if(meta.limit_source==='openrouter_in_flight_budget'||status===429){code='media_provider_rate_limit';message='The media provider is busy or rate-limited. No credits were charged.';http=429}
  else if(status===401){code='media_provider_authentication';message='The media provider rejected its credentials. Ask the administrator to check configuration. No credits were charged.';http=403}
  else if(status===402){code='media_provider_payment';message='The provider account or its spending limit cannot cover this request. No credits were charged.';http=403}
  else if(status===403){code='media_provider_policy';message='The media provider refused the request under its access or routing policy. No credits were charged.';http=403}
  else if(status===404){code='media_provider_route';message='The selected model or approved provider route is unavailable. No credits were charged.'}
  else if([400,422].includes(status)){code='media_provider_parameters';message='The approved provider rejected the model request or its options. No credits were charged.'}
  // This is the server transport’s own fail-closed reason. Keep it server-side,
  // never in the user-visible HttpError. Unknown values must not be retained.
  const reason=status===403&&exact==='Media key needs an approved daily spending limit'
    ? MEDIA_HEALTH_REASONS.find(v=>v===root.reason&&v!=='ready'&&v!=='health_unreachable'&&v!=='diagnostic_unavailable'):undefined;
  const upstream=root.providerStatus;
  const keyDiagnostic=reason?{mediaKeyReason:reason,...(typeof upstream==='number'&&Number.isInteger(upstream)&&upstream>=100&&upstream<=599?{mediaKeyProviderStatus:upstream}:{})}:{};
  // Provider error messages/raw metadata may contain prompts or credentials. Only
  // exact schema-known field names are retained from structured parameter fields.
  const parameter=code==='media_provider_parameters'?
    IMAGE_REQUEST_FIELDS.find(field=>field===err.param||field===meta.param):undefined;
  const parameterDiagnostic=parameter?{mediaProviderParameter:parameter}:{};
  return {status,code,keyDiagnostic,parameterDiagnostic,error:new HttpError(http,message,code)};
}

const IMAGE_REQUEST_FIELDS=['model','prompt','resolution','aspect_ratio','size','quality','output_format','background','n','input_references','provider','response_format','seed'] as const;
const IMAGE_OPTION_VALUES:Readonly<Record<string,readonly string[]>>={
  resolution:['512','768','1K','1.5K','2K','2.5K','3.5K','4K','8K'],
  aspect_ratio:['1:1','1:2','2:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','9:19.5','19.5:9','9:20','20:9','9:21','21:9','auto','1:4','4:1','1:8','8:1'],
  quality:['auto','low','medium','high','xhigh','max'],output_format:['png','jpeg','webp'],background:['auto','transparent','opaque'],
};
/** Safe server-only request snapshot. Never retain arbitrary provider metadata,
 * user text, signed URLs or unrecognized option values. */
export function safeImageRequestOptions(provider:string,options:Record<string,string|undefined>,references:number){
  const pinned=['seed','alibaba','recraft','sourceful'].find(v=>v===provider);
  const safe:Record<string,string|number>={count:1};
  if(pinned)safe.provider=pinned;
  if(Number.isSafeInteger(references)&&references>=0&&references<=4)safe.referenceCount=references;
  for(const [key,values] of Object.entries(IMAGE_OPTION_VALUES)){
    const value=options[key];if(value!==undefined&&values.includes(value))safe[key]=value;
  }
  return safe;
}
export const MEDIA_HEALTH_REASONS=['ready','media_key_missing','media_key_matches_chat','worker_cap_invalid','provider_unreachable','media_key_format_invalid','media_request_aborted','provider_fetch_timeout','provider_fetch_aborted','provider_fetch_type_error','provider_redirect_rejected','provider_auth_failed','provider_http_error','provider_response_invalid','provider_management_key','provider_limit_missing','provider_limit_above_cap','provider_reset_not_daily','provider_remaining_invalid','provider_budget_exhausted','health_unreachable','diagnostic_unavailable'] as const;
export type MediaHealthReason=typeof MEDIA_HEALTH_REASONS[number];
export type MediaHealth={status:'ready'|'not-ready'|'unreachable';reason:MediaHealthReason;workerLimitUsd:number|null;providerLimitUsd:number|null;providerRemainingUsd:number|null;providerReset:'daily'|'weekly'|'monthly'|'none'|'unknown';providerStatus:number|null};
export async function readMediaHealth(userId:string):Promise<MediaHealth>{
  const fallback:MediaHealth={status:'unreachable',reason:'health_unreachable',workerLimitUsd:null,providerLimitUsd:null,providerRemainingUsd:null,providerReset:'unknown',providerStatus:null};
  try{
    const r=await openRouterMediaFetch({userId,path:'/providers/media-health',method:'GET',signal:AbortSignal.timeout(12000)});
    if(!r.ok)return fallback;
    const d=await r.json();
    const positive=(v:unknown,max:number)=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=max?v:null;
    const workerLimitUsd=positive(d?.workerLimitUsd,100),providerLimitUsd=positive(d?.providerLimitUsd,1_000_000);
    const providerRemainingUsd=typeof d?.providerRemainingUsd==='number'&&Number.isFinite(d.providerRemainingUsd)&&d.providerRemainingUsd>=0&&d.providerRemainingUsd<=1_000_000?d.providerRemainingUsd:null;
    const providerReset=d?.providerReset==='daily'||d?.providerReset==='weekly'||d?.providerReset==='monthly'||d?.providerReset==='none'?d.providerReset:'unknown';
    const providerStatus=Number.isInteger(d?.providerStatus)&&d.providerStatus>=100&&d.providerStatus<=599?d.providerStatus:null;
    const declared=MEDIA_HEALTH_REASONS.find(v=>v===d?.reason);
    const legacy=d?.reason===undefined;
    const ready=d?.ready===true&&workerLimitUsd!==null&&providerLimitUsd!==null&&providerLimitUsd<=workerLimitUsd&&(legacy||(declared==='ready'&&providerReset==='daily'&&providerRemainingUsd!==null&&providerRemainingUsd>0&&providerRemainingUsd<=providerLimitUsd&&providerStatus===200));
    return {status:ready?'ready':'not-ready',reason:ready?'ready':declared&&declared!=='ready'?declared:'diagnostic_unavailable',workerLimitUsd,providerLimitUsd,providerRemainingUsd,providerReset,providerStatus};
  }catch{return fallback}
}
