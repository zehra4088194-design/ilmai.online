import 'server-only';
import { openRouterMediaFetch } from '@/lib/openrouter-direct';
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
  return validCatalogId(id)&&allowed.includes(id)&&!strings(config.disabled_models).includes(id);
}
export function configuredMediaIds(config:Record<string,unknown>) {return strings(config.openrouter_allowed_models).filter(id=>allowedMediaModel(id,config));}
/** OpenRouter documents a 2K default for Seedream. Endpoint enum ordering is
 * not a default guarantee. Preserve every advertised option, but prefer 2K
 * for this exact reviewed pair and expose the same ordering to clients. */
export function preferredImageParameters(id:string,provider:string,params:Record<string,Param>):Record<string,Param> {
  if(id!=='bytedance-seed/seedream-4.5'||provider!=='seed')return params;
  const resolution=params.resolution;
  const values=strings(resolution?.values);
  if(!values.includes('2K')||values[0]==='2K')return params;
  return {...params,resolution:{...resolution,values:['2K',...values.filter(v=>v!=='2K')]}};
}
export function imageOptions(m:OpenRouterImage, key:string) { return strings(m.params[key]?.values); }
export function safeRange(m:OpenRouterImage,key:string) { return m.params[key]?.type==='range' ? {min:Number(m.params[key].min),max:Number(m.params[key].max)}:null; }
export function imageOptionsForUser(model:OpenRouterImage) {
  const keys=['aspect_ratio','resolution','quality','output_format','n','background'];
  return keys.filter(key=>key==='n'?!!safeRange(model,'n'):imageOptions(model,key).length>0);
}
export async function orMediaJson(userId:string,path:string,method:'GET'|'POST'='GET',body?:unknown,timeout=20000) {
  const response=await openRouterMediaFetch({userId,path,method,body,signal:AbortSignal.timeout(timeout)});
  if (!response.ok) throw new HttpError(response.status>=500?503:response.status,'OpenRouter media request failed ('+response.status+')','openrouter_media_error');
  const parsed=await response.json().catch(()=>null);
  if (!parsed || typeof parsed!=='object') throw new HttpError(502,'OpenRouter returned invalid media data');
  return parsed as Record<string,unknown>;
}
type CatalogMode = 'image'|'video';
type CatalogRow = Record<string,unknown>;
const validCatalogId = (id:unknown): id is string => typeof id==='string' && id.length<=200 &&
  /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/.test(id);
function catalogRows(data:Record<string,unknown>,mode:CatalogMode):CatalogRow[]{
  if(!Array.isArray(data.data))throw new HttpError(503,'OpenRouter '+mode+' catalogue unavailable');
  const seen=new Set<string>();
  return data.data.map(object).filter(row=>{
    if(!validCatalogId(row.id)||seen.has(row.id))return false;
    seen.add(row.id);return true;
  });
}
async function discoverMedia(userId:string,mode:CatalogMode):Promise<CatalogRow[]> {
  return catalogRows(await orMediaJson(userId,mode==='image'?'/v1/images/models':'/v1/videos/models'),mode);
}
type EndpointMetadata=Record<string,unknown>;
export async function openRouterImages(userId:string,discovered?:CatalogRow[],onlyIds?:string[],endpointMetadata?:EndpointMetadata):Promise<OpenRouterImage[]> {
  const available=(discovered??await discoverMedia(userId,'image')).filter(row=>typeof row.id==='string'&&Object.hasOwn(IMAGE_PROVIDERS,row.id)&&(!onlyIds||onlyIds.includes(row.id)));
  const selected=await Promise.allSettled(available.map(async row=>{
    const id=String(row.id); const provider=IMAGE_PROVIDERS[id];
    const result=endpointMetadata?object(endpointMetadata[id]):await orMediaJson(userId,'/v1/images/models/'+id+'/endpoints');
    const endpoint=Array.isArray(result.endpoints)?result.endpoints.map(object).find(e=>e.provider_tag===provider):undefined;
    if (!endpoint || !Array.isArray(endpoint.pricing)) throw new Error('Provider unavailable');
    const pricing=endpoint.pricing as ImagePriceLine[];
    const params=preferredImageParameters(id,provider,object(endpoint.supported_parameters) as Record<string,Param>);
    const inputs=modalityTypes(endpoint);
    const refs=params.input_references;
    if((inputs.length&&!inputs.includes('text'))||(refs?.type==='range'&&Number(refs.min)>0))throw new Error('Different input workflow required');
    if(strings(params.output_format?.values).some(format=>!['png','jpeg','webp'].includes(format)))throw new Error('Unsupported output format');
    const resolutions=strings(params.resolution?.values);
    // Every offered resolution must be priced. Do not treat a new, unknown
    // price variant as equivalent to a known base SKU.
    for(const resolution of resolutions.length?resolutions:[undefined])imageUsd(pricing,1,0,resolution);
    return {id,name:String(row.name??id),description:String(row.description??''),provider,params,pricing};
  }));
  return selected.flatMap(result=>result.status==='fulfilled'?[result.value]:[]);
}
export async function openRouterVideos(userId:string,discovered?:CatalogRow[],onlyIds?:string[],endpointMetadata?:EndpointMetadata):Promise<OpenRouterVideo[]> {
  const catalog=(discovered??await discoverMedia(userId,'video')).flatMap(row=>{
    const id=String(row.id??''); if(!Object.hasOwn(VIDEO_PROVIDERS,id)||(onlyIds&&!onlyIds.includes(id)))return [];
    const durations=integers(row.supported_durations).filter(x=>x<=30);
    const resolutions=strings(row.supported_resolutions);const ratios=strings(row.supported_aspect_ratios);
    const skus=object(row.pricing_skus) as Record<string,string>;
    const audio=row.generate_audio===true,frames=id.startsWith('x-ai/')&&strings(row.supported_frame_images).some(v=>['first_frame','first','start'].includes(v));
    if(!durations.length||!resolutions.length||!ratios.length)return [];
    if(strings(row.required_input_modalities).some(mode=>mode!=='text')||(modalityTypes(row).length&&!modalityTypes(row).includes('text')))return [];
    try { for(const resolution of resolutions){videoUsd(id,skus,durations[0],resolution,false,0);if(audio)videoUsd(id,skus,durations[0],resolution,true,0);} }
    catch{return []}
    return [{id,name:String(row.name??id),description:String(row.description??''),provider:VIDEO_PROVIDERS[id],durations,ratios,resolutions,audio,frames,skus}];
  });
  const verified=await Promise.allSettled(catalog.map(async m=>{
    const result=endpointMetadata?object(endpointMetadata[m.id]):await orMediaJson(userId,'/openrouter/models/'+m.id+'/endpoints');
    const endpoints=object(result.data).endpoints;
    if(!Array.isArray(endpoints)||endpoints.length!==1||object(endpoints[0]).tag!==m.provider)throw new Error('Representative provider cannot be verified');
    return m;
  }));
  return verified.flatMap(r=>r.status==='fulfilled'?[r.value]:[]);
}
export type MediaDiscoveryStatus = 'verified'|'review-required'|'unavailable'|'different-workflow';
export type MediaDiscoveryModel = {
  id:string;name:string;description:string;provider:string;features:string[];
  status:MediaDiscoveryStatus;statusDetail:string;canEnable:boolean;
};
function modalityTypes(row:CatalogRow) {
  const typed=Array.isArray(row.input_modalities)?row.input_modalities.map(object).map(v=>v.type).filter((x):x is string=>typeof x==='string'):[];
  return typed.length?typed:strings(object(row.architecture).input_modalities);
}
/** Discovery never expands a paid allowlist. Only an exact, reviewed model/provider
 * pair with a current supported price may be enabled. Unknown metadata stays
 * visible for administrators, but no inference request can target it. */
export async function openRouterAdminCatalog(userId:string,mode:CatalogMode):Promise<MediaDiscoveryModel[]> {
  const reviewed=mode==='image'?IMAGE_PROVIDERS:VIDEO_PROVIDERS;
  const params=new URLSearchParams({mode,reviewed:Object.keys(reviewed).sort().join(',')});
  let discovered:CatalogRow[],metadata:EndpointMetadata;
  try{
    const batch=await orMediaJson(userId,'/providers/media-catalogue?'+params,'GET',undefined,25000);
    discovered=catalogRows(batch,mode);metadata=object(batch.endpoints);
  }catch(error){
    // Direct catalogue errors remain unavailable; no Worker fallback.
    if(!(error instanceof HttpError)||error.status!==404)throw error;
    discovered=await discoverMedia(userId,mode);metadata={};
  }
  const verified=mode==='image'?await openRouterImages(userId,discovered,undefined,metadata):await openRouterVideos(userId,discovered,undefined,metadata);
  const byId=new Map<string,MediaBase>();
  for(const model of verified)byId.set(model.id,model);
  return discovered.map(row=>{
    const id=String(row.id),match=byId.get(id);
    const inputs=modalityTypes(row),required=strings(row.required_input_modalities);
    const different=required.some(input=>input!=='text')||(inputs.length>0&&!inputs.includes('text'));
    const features=mode==='image'?strings(object(object(row.supported_parameters).resolution).values):
      [...strings(row.supported_resolutions),...integers(row.supported_durations).map(n=>n+'s')];
    const status:MediaDiscoveryStatus=match?'verified':Object.hasOwn(reviewed,id)?'unavailable':different?'different-workflow':'review-required';
    const statusDetail=match?'Current fixed-unit price and pinned provider verified. Model allowlist is separate from paid launch.':
      status==='unavailable'?'Previously reviewed model; current provider, parameters or price could not be verified. Generation remains blocked.':
      status==='different-workflow'?'This model requires a different input workflow (e.g. an image, audio or video). Not supported by the current prompt-only generation flow.':
      'Discovered from the official OpenRouter catalogue. Request parameters and billing SKU mapping require review before generation.';
    return {id,name:String(row.name??id),description:String(row.description??''),provider:match?'OpenRouter / '+match.provider:'OpenRouter',features,status,statusDetail,canEnable:!!match};
  }).sort((a,b)=>Number(b.canEnable)-Number(a.canEnable)||a.name.localeCompare(b.name));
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
