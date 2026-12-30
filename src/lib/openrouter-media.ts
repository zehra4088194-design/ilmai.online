import 'server-only';
import { aiRouterFetch } from '@/lib/ai-router';
import { HttpError } from '@/lib/http';
import { walletDb } from '@/lib/supabase/admin';
import { IMAGE_PROVIDERS, VIDEO_PROVIDERS, imageUsd, videoUsd, mediaQuote, assertRetailCoverage, type ChargePolicy, type ImagePriceLine } from './openrouter-media-pricing';

type Param = { type?: string; values?: unknown[]; min?: number; max?: number };
type MediaBase = {id:string;name:string;description:string;provider:string};
export type OpenRouterImage = MediaBase & { params:Record<string,Param>; pricing:ImagePriceLine[] };
export type OpenRouterVideo = MediaBase & { durations:number[]; ratios:string[]; resolutions:string[]; audio:boolean; frames:boolean; skus:Record<string,string> };
const object = (v:unknown):Record<string,unknown> => typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Record<string,unknown>:{};
const strings = (v:unknown):string[] => Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];
const integers = (v:unknown):number[] => Array.isArray(v)?v.filter((x):x is number=>Number.isSafeInteger(x)&&x>0):[];
export const isOpenRouterMedia = (config:Record<string,unknown>) => config.media_provider==='openrouter';
export function allowedMediaModel(id:string, config:Record<string,unknown>) {
  // Keep legacy IDs isolated; new model allowlist is explicit and fail-closed.
  const allowed=strings(config.openrouter_allowed_models);
  return allowed.includes(id)&&!strings(config.disabled_models).includes(id);
}
export function imageOptions(m:OpenRouterImage, key:string) { return strings(m.params[key]?.values); }
export function safeRange(m:OpenRouterImage,key:string) { return m.params[key]?.type==='range' ? {min:Number(m.params[key].min),max:Number(m.params[key].max)}:null; }
export function imageOptionsForUser(model:OpenRouterImage) {
  const keys=['aspect_ratio','resolution','quality','output_format','n','background'];
  return keys.filter(key=>key==='n'?!!safeRange(model,'n'):imageOptions(model,key).length>0);
}
export async function orMediaJson(userId:string,path:string,method:'GET'|'POST'='GET',body?:unknown,timeout=20000) {
  const response=await aiRouterFetch({userId,path,method,body,signal:AbortSignal.timeout(timeout)});
  if (!response.ok) throw new HttpError(response.status>=500?503:response.status,'OpenRouter media request failed ('+response.status+')','openrouter_media_error');
  const parsed=await response.json().catch(()=>null);
  if (!parsed || typeof parsed!=='object') throw new HttpError(502,'OpenRouter returned invalid media data');
  return parsed as Record<string,unknown>;
}
export async function openRouterImages(userId:string):Promise<OpenRouterImage[]> {
  const catalog=await orMediaJson(userId,'/v1/images/models');
  if (!Array.isArray(catalog.data)) throw new HttpError(503,'OpenRouter image catalogue unavailable');
  const available=catalog.data.map(object).filter(row=>typeof row.id==='string'&&Object.hasOwn(IMAGE_PROVIDERS,row.id));
  const selected=await Promise.allSettled(available.map(async row=>{
    const id=String(row.id); const provider=IMAGE_PROVIDERS[id];
    const result=await orMediaJson(userId,'/v1/images/models/'+id+'/endpoints');
    const endpoint=Array.isArray(result.endpoints)?result.endpoints.map(object).find(e=>e.provider_tag===provider):undefined;
    if (!endpoint || !Array.isArray(endpoint.pricing)) throw new Error('Provider unavailable');
    const pricing=endpoint.pricing as ImagePriceLine[];
    const params=object(endpoint.supported_parameters) as Record<string,Param>;
    // Verify at least one quote, and fail closed if any SKU is unsupported.
    const resolution=strings(params.resolution?.values)[0];
    imageUsd(pricing,1,0,resolution);
    return {id,name:String(row.name??id),description:String(row.description??''),provider,params,pricing};
  }));
  return selected.flatMap(result=>result.status==='fulfilled'?[result.value]:[]);
}
export async function openRouterVideos(userId:string):Promise<OpenRouterVideo[]> {
  const result=await orMediaJson(userId,'/v1/videos/models');
  if(!Array.isArray(result.data)) throw new HttpError(503,'OpenRouter video catalogue unavailable');
  const catalog=result.data.map(object).flatMap(row=>{
    const id=String(row.id??''); if(!Object.hasOwn(VIDEO_PROVIDERS,id))return [];
    const durations=integers(row.supported_durations).filter(x=>x<=30);
    const resolutions=strings(row.supported_resolutions);const ratios=strings(row.supported_aspect_ratios);
    const skus=object(row.pricing_skus) as Record<string,string>;
    const audio=row.generate_audio===true,frames=id.startsWith('x-ai/')&&strings(row.supported_frame_images).some(v=>['first_frame','first','start'].includes(v));
    if(!durations.length||!resolutions.length||!ratios.length)return [];
    try { videoUsd(id,skus,durations[0],resolutions[0],false,0); }
    catch{return []}
    return [{id,name:String(row.name??id),description:String(row.description??''),provider:VIDEO_PROVIDERS[id],durations,ratios,resolutions,audio,frames,skus}];
  });
  const verified=await Promise.allSettled(catalog.map(async m=>{
    const result=await orMediaJson(userId,'/openrouter/models/'+m.id+'/endpoints');
    const endpoints=object(result.data).endpoints;
    if(!Array.isArray(endpoints)||endpoints.length!==1||object(endpoints[0]).tag!==m.provider)throw new Error('Representative provider cannot be verified');
    return m;
  }));
  return verified.flatMap(r=>r.status==='fulfilled'?[r.value]:[]);
}
export async function mediaChargePolicy(config:Record<string,unknown>):Promise<ChargePolicy> {
  if(!isOpenRouterMedia(config)) throw new HttpError(503,'OpenRouter media is not configured');
  const [response,plans,prices]=await Promise.all([
    walletDb().from('settings').select('key,value').in('key',['credits_per_usd','min_credits_per_msg']),
    walletDb().from('billing_plans').select('id,credits_per_period').eq('active',true).is('archived_at',null).gt('credits_per_period',0),
    walletDb().from('billing_plan_prices').select('plan_id,amount').eq('currency','USD').eq('enabled',true),
  ]);
  if(response.error||plans.error||prices.error)throw new HttpError(503,'Wallet price settings unavailable');
  const value=new Map((response.data??[]).map((r:{key:string;value:unknown})=>[r.key,r.value]));
  // No guessed/default money policy; all four values must be explicitly present.
  const policy={creditsPerUsd:Number(value.get('credits_per_usd')),minimum:Number(value.get('min_credits_per_msg')),multiplier:Number(config.openrouter_cost_multiplier),maxProviderUsd:Number(config.openrouter_max_cost_usd)};
  const offers=(plans.data??[]).flatMap((p:{id:string;credits_per_period:number})=>(prices.data??[]).filter((r:{plan_id:string})=>r.plan_id===p.id).map((r:{amount:number})=>({amountUsd:Number(r.amount),credits:Number(p.credits_per_period)})));
  try {mediaQuote(.000001,policy);assertRetailCoverage(policy.creditsPerUsd,policy.multiplier,offers)}catch{throw new HttpError(503,'Media pricing is unavailable: check the margin against shared-wallet plans','media_pricing_unconfigured')}
  return policy;
}
export function requireMediaQuote(usd:number, policy:ChargePolicy) {
  try{return mediaQuote(usd,policy)}catch(error){throw new HttpError(400,error instanceof Error?error.message:'Media price unavailable','media_quote_unavailable')}
}
export function providerPolicy(model:MediaBase) {return {only:[model.provider],allow_fallbacks:false,data_collection:'deny'};}
