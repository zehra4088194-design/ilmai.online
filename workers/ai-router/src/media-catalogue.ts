import type {Env} from './env';
import {fetchOpenRouter} from './providers';
import {asObject,readBoundedJson} from './media-json';

const MODEL_ID=/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_REVIEWED=20, MAX_PARALLEL=4, TTL_SECONDS=60;
const pick=(row:Record<string,unknown>,keys:readonly string[])=>Object.fromEntries(keys.filter(k=>Object.hasOwn(row,k)).map(k=>[k,row[k]]));
const rowFields=['id','name','description','architecture','input_modalities','required_input_modalities','supported_parameters','supported_durations','supported_resolutions','supported_aspect_ratios','pricing_skus','generate_audio','supported_frame_images'] as const;
const imageEndpointFields=['provider_tag','pricing','supported_parameters','input_modalities','architecture'] as const;
const response=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});

async function readMetadata(env:Env,path:string,signal:AbortSignal,maxBytes:number){
  const result=await fetchOpenRouter(env,path,{method:'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(7000)])}).catch(()=>null);
  if(!result)return {status:503,data:null};
  if(!result.ok){await result.body?.cancel().catch(()=>undefined);return {status:result.status,data:null}}
  const data=await readBoundedJson(result,maxBytes);
  return {status:data===null?502:200,data};
}

/** Signed, metadata-only batch. One request gate admission replaces N individual
 * model endpoint checks. The upstream fan-out is bounded and cache contains only
 * allowlisted catalogue fields, never key health or any generation response. */
export async function mediaCatalogue(request:Request,env:Env){
  const url=new URL(request.url),mode=url.searchParams.get('mode'),raw=url.searchParams.get('reviewed');
  let parameterCount=0;url.searchParams.forEach(()=>{parameterCount++});
  if((mode!=='image'&&mode!=='video')||raw===null||parameterCount!==2)return response({error:'Invalid media catalogue selection'},400);
  const ids=raw.split(',');
  if(ids.length<1||ids.length>MAX_REVIEWED||ids.some(x=>x.length>200||!MODEL_ID.test(x))||new Set(ids).size!==ids.length)return response({error:'Invalid media catalogue selection'},400);
  const ordered=[...ids].sort();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(mode+'\n'+ordered.join('\n'))))).map(x=>x.toString(16).padStart(2,'0')).join('');
  const cacheKey=new Request(url.origin+'/__media-catalogue-cache/v1/'+mode+'/'+hash);
  const cache=typeof caches==='undefined'?undefined:(caches as CacheStorage & {default?:Cache}).default;
  try{
    const hit=await cache?.match(cacheKey);
    if(hit)return new Response(hit.body,{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  }catch{/* Cache is an optimization, not a gate. */}
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(18000)]);
  const catalogue=await readMetadata(env,mode==='image'?'/images/models':'/videos/models',signal,2*1024*1024);
  const data=asObject(catalogue.data).data;
  if(catalogue.status!==200||!Array.isArray(data)||data.length>1000)return response({error:'Media catalogue unavailable',providerStatus:catalogue.status},catalogue.status===429?429:503);
  const seen=new Set<string>();
  const rows=data.map(asObject).filter(row=>{
    const id=row.id;
    if(typeof id!=='string'||id.length>200||!/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/.test(id)||seen.has(id))return false;
    seen.add(id);return true;
  }).map(row=>pick(row,rowFields));
  const selected=ordered.filter(id=>seen.has(id));
  const endpoints:Record<string,unknown>={};let cursor=0,failed=0;
  await Promise.all(Array.from({length:Math.min(MAX_PARALLEL,selected.length)},async()=>{
    while(cursor<selected.length){
      const id=selected[cursor++]!;
      if(signal.aborted){failed++;continue}
      const path=mode==='image'?'/images/models/'+id+'/endpoints':'/models/'+id+'/endpoints';
      const checked=await readMetadata(env,path,signal,128*1024);
      if(checked.status!==200){failed++;continue}
      const q=asObject(checked.data);
      if(mode==='image'&&Array.isArray(q.endpoints)){
        endpoints[id]={endpoints:q.endpoints.map(asObject).map(e=>pick(e,imageEndpointFields))};
      }else if(mode==='video'&&Array.isArray(asObject(q.data).endpoints)){
        endpoints[id]={data:{endpoints:(asObject(q.data).endpoints as unknown[]).map(asObject).map(e=>pick(e,['tag']))}};
      }else failed++;
    }
  }));
  const payload={data:rows,endpoints,verificationIncomplete:failed>0,checkedAt:new Date().toISOString()};
  // Even a partial endpoint check can render unknown/locked entries. Cache it
  // briefly to prevent retry storms; paid calls always revalidate independently.
  try{await cache?.put(cacheKey,Response.json(payload,{headers:{'Cache-Control':'public, max-age='+TTL_SECONDS}}))}catch{/* no cache */}
  return response(payload);
}
