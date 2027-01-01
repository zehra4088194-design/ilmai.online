import 'server-only';
import { HttpError } from './http';
import { aiRouterFetch } from './ai-router';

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
  return {status,code,error:new HttpError(http,message,code)};
}

export type MediaHealth={status:'ready'|'not-ready'|'unreachable',workerLimitUsd:number|null,providerLimitUsd:number|null};
export async function readMediaHealth(userId:string):Promise<MediaHealth>{
  const fallback={status:'unreachable',workerLimitUsd:null,providerLimitUsd:null} as const;
  try{
    const r=await aiRouterFetch({userId,path:'/providers/media-health',method:'GET',signal:AbortSignal.timeout(10000)});
    if(!r.ok)return fallback;
    const d=await r.json();
    const cap=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100?v:null;
    const workerLimitUsd=cap(d?.workerLimitUsd),providerLimitUsd=cap(d?.providerLimitUsd);
    return {status:d?.ready===true&&workerLimitUsd!==null&&providerLimitUsd!==null&&providerLimitUsd<=workerLimitUsd?'ready':'not-ready',workerLimitUsd,providerLimitUsd};
  }catch{return fallback}
}
