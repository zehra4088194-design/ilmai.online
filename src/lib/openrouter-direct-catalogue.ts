import 'server-only';
import {HttpError} from '@/lib/http';
type Mode='image'|'video';
type Get=(path:string,signal?:AbortSignal)=>Promise<Response>;
const MODEL_ID=/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CATALOGUE_ID=/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/;
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const pick=(r:Record<string,unknown>,keys:readonly string[])=>Object.fromEntries(keys.filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]]));
const rowFields=['id','name','description','architecture','input_modalities','required_input_modalities','supported_parameters','supported_durations','supported_resolutions','supported_aspect_ratios','pricing_skus','generate_audio','supported_frame_images'] as const;
const endpointFields=['provider_tag','pricing','supported_parameters','input_modalities','architecture'] as const;
async function boundedJson(r:Response,limit:number):Promise<unknown>{
 const reader=r.body?.getReader();if(!reader)return null;
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit)return null;chunks.push(part.value)}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}return JSON.parse(new TextDecoder().decode(bytes))}catch{return null}finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
}
async function read(get:Get,path:string,deadline:number,maxBytes:number){
 const remaining=deadline-Date.now();if(remaining<=0)return {status:503,data:null};
 try{const signal=AbortSignal.timeout(Math.min(7000,remaining));const r=await get(path,signal);if(!r.ok){await r.body?.cancel().catch(()=>undefined);return {status:r.status,data:null}}const data=await boundedJson(r,maxBytes);return signal.aborted||Date.now()>=deadline||data===null?{status:503,data:null}:{status:200,data}}catch{return {status:503,data:null}}
}
/** Metadata only. Discovery never expands paid inference allowlists. */
export async function openRouterDirectCatalogue(mode:Mode,reviewed:readonly string[],get:Get){
 if((mode!=='image'&&mode!=='video')||reviewed.length<1||reviewed.length>20||new Set(reviewed).size!==reviewed.length||reviewed.some(x=>x.length>200||!MODEL_ID.test(x)))throw new HttpError(400,'Invalid media catalogue selection');
 const deadline=Date.now()+18000;
 const list=await read(get,mode==='image'?'/images/models':'/videos/models',deadline,2*1024*1024);
 const data=object(list.data).data;
 if(list.status!==200||!Array.isArray(data)||data.length>1000)throw new HttpError(list.status===429?429:503,'OpenRouter media catalogue unavailable','openrouter_media_catalogue_unavailable');
 const seen=new Set<string>();
 const rows=data.map(object).filter(r=>{const id=r.id;if(typeof id!=='string'||id.length>200||!CATALOGUE_ID.test(id)||seen.has(id))return false;seen.add(id);return true}).map(r=>pick(r,rowFields));
 const selected=[...reviewed].sort().filter(id=>seen.has(id));
 const endpoints:Record<string,unknown>={};let cursor=0,failed=0;
 await Promise.all(Array.from({length:Math.min(4,selected.length)},async()=>{while(cursor<selected.length){const id=selected[cursor++]!;if(Date.now()>=deadline){failed++;continue}const result=await read(get,mode==='image'?'/images/models/'+id+'/endpoints':'/models/'+id+'/endpoints',deadline,128*1024);if(result.status!==200){failed++;continue}const q=object(result.data);if(mode==='image'&&Array.isArray(q.endpoints)){endpoints[id]={endpoints:q.endpoints.map(object).map(e=>pick(e,endpointFields))}}else if(mode==='video'&&Array.isArray(object(q.data).endpoints)){endpoints[id]={data:{endpoints:(object(q.data).endpoints as unknown[]).map(object).map(e=>pick(e,['tag']))}}}else failed++}}));
 return {data:rows,endpoints,verificationIncomplete:failed>0,checkedAt:new Date().toISOString()};
}
