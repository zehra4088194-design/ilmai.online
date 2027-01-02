/** Local, deterministic Video Studio helpers. No network, provider, wallet or storage calls. */
export const MAX_VIDEO_PROMPT=6000;
export type VideoModel = {
  id:string;name:string;description:string;provider?:string;
  supportedAspectRatios:string[];supportedDurations:number[];supportedResolutions:string[];
  supportedFrameImages:string[];generateAudio:boolean;price:number|null;reservationByOptions?:Record<string,number>;
};
export type VideoSettings={duration:number;aspectRatio:string;resolution:string;generateAudio:boolean};
export const VIDEO_TEMPLATES=[
  {id:'product-ad',title:'Product ad',description:'A polished product reveal',prompt:'Show the product in a clean studio with a slow camera push-in, crisp detail and soft directional lighting. Finish with a clear hero shot.'},
  {id:'cinematic',title:'Cinematic scene',description:'Film-like movement and atmosphere',prompt:'Create a cinematic scene with a carefully composed wide establishing shot, natural movement, atmospheric lighting and a smooth camera transition.'},
  {id:'education',title:'Educational explainer',description:'Simple and clear visual learning',prompt:'Visualize the topic in a clear, uncluttered educational scene. Introduce the main idea, show the change or process step by step, and keep the action easy to follow.'},
  {id:'social',title:'Social short',description:'An engaging vertical-style story',prompt:'Start with an immediately interesting visual action, keep the subject clearly framed, use purposeful motion and end on a memorable visual.'},
  {id:'nature',title:'Nature timelapse',description:'Immersive environmental visuals',prompt:'Capture a natural environment with a gentle change over time, realistic movement, rich texture and consistent light. Keep the transitions smooth.'},
  {id:'brand',title:'Brand showcase',description:'A consistent branded look',prompt:'Present the brand or idea with a cohesive visual identity, deliberate camera movement, uncluttered composition and a clean closing frame.'},
] as const;
export function appendVideoPrompt(current:string,addition:string):string|null{
  const text=addition.trim(),base=current.trim();
  if(!text)return current;
  const combined=base?base+'\n\n'+text:text;
  return combined.length<=MAX_VIDEO_PROMPT?combined:null;
}
export function currentModelQuote(model:VideoModel,settings:VideoSettings,requiresQuote:boolean,creditsPerSecond:number,maxDuration:number):number|undefined{
  if(!model.supportedDurations.includes(settings.duration)||settings.duration>maxDuration||
    !model.supportedAspectRatios.includes(settings.aspectRatio)||!model.supportedResolutions.includes(settings.resolution)||
    (settings.generateAudio&&!model.generateAudio))return undefined;
  const value=requiresQuote?model.reservationByOptions?.[[settings.duration,settings.resolution,settings.generateAudio].join('|')]:
    creditsPerSecond>0?creditsPerSecond*settings.duration:undefined;
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:undefined;
}
export type PromptDetails={action:string;camera:string;lighting:string;style:string;ending:string};
export const EMPTY_PROMPT_DETAILS:PromptDetails={action:'',camera:'',lighting:'',style:'',ending:''};
export function structuredVideoPrompt(base:string,details:PromptDetails):string|null{
  const parts=(Object.keys(EMPTY_PROMPT_DETAILS) as (keyof PromptDetails)[]).flatMap(key=>{
    const value=details[key].trim();
    return value?[key.charAt(0).toUpperCase()+key.slice(1)+': '+value]:[];
  });
  if(!base.trim()&&!parts.length)return '';
  if(!parts.length)return base;
  return appendVideoPrompt(base,parts.join('\n'));
}
export type BrandKit={name:string;primary:string;secondary:string;tone:string;cta:string};
export const EMPTY_BRAND_KIT:BrandKit={name:'',primary:'',secondary:'',tone:'',cta:''};
const color=(value:unknown)=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value.toUpperCase():'';
const clean=(value:unknown,max:number)=>typeof value==='string'?value.trim().slice(0,max):'';
export function sanitizeBrandKit(value:unknown):BrandKit{
  const v=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
  return {name:clean(v.name,80),primary:color(v.primary),secondary:color(v.secondary),tone:clean(v.tone,160),cta:clean(v.cta,160)};
}
export function brandKitStorageKey(accountId:string){return accountId?'ilmai.video.brand-kit.v1:'+encodeURIComponent(accountId):null;}
export function brandKitPrompt(kit:BrandKit){
  const v=sanitizeBrandKit(kit);
  return [v.name&&'Brand name: '+v.name,v.primary&&'Primary brand color: '+v.primary,v.secondary&&'Secondary brand color: '+v.secondary,v.tone&&'Brand tone: '+v.tone,v.cta&&'Desired call to action: '+v.cta].filter(Boolean).join('\n');
}
export const VIDEO_PHASES=[['queued','Queued'],['submitted','Submitted'],['processing','Creating'],['downloading','Preparing'],['storing','Saving'],['ready','Ready']] as const;
export function videoPhaseState(status:string){return VIDEO_PHASES.map(([id,label])=>({id,label,current:status===id}));}

type ReuseSource={model:string;prompt:string;config:Record<string,unknown>};
export function reuseVideoDraft(job:ReuseSource,models:readonly VideoModel[],requiresQuote:boolean,creditsPerSecond:number,maxDuration:number){
  const prompt=typeof job.prompt==='string'?job.prompt.trim():'';
  if(prompt.length<3||prompt.length>MAX_VIDEO_PROMPT)return null;
  const config=job.config&&typeof job.config==='object'?job.config:{};
  const original=models.find(m=>m.id===job.model);
  const requested={duration:typeof config.duration==='number'?config.duration:NaN,
    aspectRatio:typeof config.aspect_ratio==='string'?config.aspect_ratio:'',
    resolution:typeof config.resolution==='string'?config.resolution:'',
    generateAudio:config.generate_audio===true};
  const candidates=original?[original]:models;
  const exact=candidates.find(m=>currentModelQuote(m,requested,requiresQuote,creditsPerSecond,maxDuration)!==undefined);
  let settings:VideoSettings|null=exact?requested:null;
  if(!settings){
    // Keep only currently priced, supported combinations; choose the first
    // compatible fallback in current catalogue order, never a hidden ranking.
    outer:for(const m of candidates){
      const durations=[...new Set([requested.duration,...m.supportedDurations])];
      const ratios=[...new Set([requested.aspectRatio,...m.supportedAspectRatios])];
      const resolutions=[...new Set([requested.resolution,...m.supportedResolutions])];
      for(const duration of durations)for(const aspectRatio of ratios)for(const resolution of resolutions)for(const generateAudio of [...new Set([requested.generateAudio,false])]){
        const option={duration,aspectRatio,resolution,generateAudio};
        if(currentModelQuote(m,option,requiresQuote,creditsPerSecond,maxDuration)!==undefined){settings=option;break outer;}
      }
    }
  }
  return {prompt,modelId:original?.id??'auto',settings,changed:!original||!exact,referenceNotCopied:!!config.first_frame_asset_id};
}
