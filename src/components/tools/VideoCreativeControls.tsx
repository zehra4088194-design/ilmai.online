'use client';
import {ChevronDown, ClipboardList, Film, Clock3, Coins, Check} from 'lucide-react';
import {VIDEO_TEMPLATES,currentModelQuote,type VideoModel,type VideoSettings} from '@/lib/video-studio-workflow';
import {providerName} from './MediaStudioControls';

type AdminTemplate={id:string;title:string;templatePrompt:string;altText:string};
export function VideoTemplateLibrary({templates,onInsert,disabled}:{templates:readonly AdminTemplate[];onInsert:(prompt:string)=>void;disabled?:boolean}){
 return <details className="group rounded-2xl border border-border bg-background/60 p-3" open>
  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-center gap-2"><Film className="h-4 w-4 text-primary"/>Creative templates</span><span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">Free <ChevronDown className="h-4 w-4 transition group-open:rotate-180"/></span></summary>
  <p className="mt-2 text-xs text-muted-foreground">Insert a starting point into your prompt and edit it freely. Nothing is generated automatically.</p>
  <div className="mt-3 grid gap-2 sm:grid-cols-2">
   {VIDEO_TEMPLATES.map(t=><button key={t.id} type="button" disabled={disabled} onClick={()=>onInsert(t.prompt)} className="rounded-xl border border-border bg-card p-3 text-left transition hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"><span className="block text-sm font-semibold">{t.title}</span><span className="mt-1 block text-xs text-muted-foreground">{t.description}</span></button>)}
   {templates.map(t=><button key={'admin-'+t.id} type="button" disabled={disabled} onClick={()=>onInsert(t.templatePrompt)} className="rounded-xl border border-border bg-card p-3 text-left transition hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"><span className="block text-sm font-semibold">{t.title}</span><span className="mt-1 block text-xs text-muted-foreground">{t.altText}</span></button>)}
  </div>
 </details>;
}
export function VideoModelCompare({models,settings,requiresQuote,creditsPerSecond,maxDuration,modelId,onSelect,disabled}:{
 models:readonly VideoModel[];settings:VideoSettings;requiresQuote:boolean;creditsPerSecond:number;maxDuration:number;modelId:string;onSelect:(id:string)=>void;disabled?:boolean;
}){
 if(!models.length)return null;
 return <details className="group rounded-2xl border border-border bg-background/60 p-3">
  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-center gap-2"><ClipboardList className="h-4 w-4 text-primary"/>Compare available models</span><ChevronDown className="h-4 w-4 text-muted-foreground transition group-open:rotate-180"/></summary>
  <p className="mt-2 text-xs text-muted-foreground">Capabilities are from your current catalogue. Estimates use your selected settings; actual charges are verified after generation.</p>
  <div className="mt-3 max-h-96 space-y-2 overflow-auto">
   {models.map(model=>{const quote=currentModelQuote(model,settings,requiresQuote,creditsPerSecond,maxDuration);return <article key={model.id} className="min-w-0 rounded-xl border border-border bg-card p-3">
    <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="break-words text-sm font-semibold">{model.name}</h4><p className="text-xs text-muted-foreground">{providerName(model)}</p></div><button type="button" disabled={disabled} aria-pressed={model.id===modelId} onClick={()=>onSelect(model.id)} className="btn-outline text-xs">{model.id===modelId?<><Check className="h-3.5 w-3.5"/>Selected</>:'Select model'}</button></div>
    <dl className="mt-3 space-y-1 text-xs text-muted-foreground"><div><dt className="inline font-medium text-foreground">Duration: </dt><dd className="inline">{model.supportedDurations.filter(n=>n<=maxDuration).map(n=>n+'s').join(', ')||'Not reported'}</dd></div><div><dt className="inline font-medium text-foreground">Resolution: </dt><dd className="inline">{model.supportedResolutions.join(', ')||'Not reported'}</dd></div><div><dt className="inline font-medium text-foreground">Ratios: </dt><dd className="inline">{model.supportedAspectRatios.join(', ')||'Not reported'}</dd></div><div><dt className="inline font-medium text-foreground">Audio: </dt><dd className="inline">{model.generateAudio?'Supported':'Not offered'}</dd><dt className="ml-2 inline font-medium text-foreground">First frame: </dt><dd className="inline">{model.supportedFrameImages.includes('first_frame')?'Supported':'Not offered'}</dd></div></dl>
    <p className="mt-2 rounded-lg bg-muted/50 p-2 text-xs font-semibold">{quote===undefined?'No verified quote for current settings':quote.toLocaleString()+' credits estimated for current settings'}</p>
   </article>})}
  </div>
 </details>;
}
export function VideoEstimate({reservation,previewOnly,duration}:{reservation:number|undefined;previewOnly:boolean;duration:number}){
 return <aside aria-label="Video credit and time estimate" className="space-y-3 rounded-2xl border border-border bg-muted/30 p-3">
  <div className="flex items-start gap-3"><Coins className="mt-0.5 h-5 w-5 shrink-0 text-primary"/><div className="min-w-0"><p className="text-xs font-semibold text-muted-foreground">{previewOnly?'Estimated reservation':'Estimated credits to reserve'}</p><p className="mt-1 text-lg font-bold tabular-nums">{reservation===undefined?'Unavailable':reservation.toLocaleString()+' credits'}</p><p className="text-xs leading-relaxed text-muted-foreground">{reservation===undefined?'No verified credit quote for these options.':'This is the current reservation estimate, not a final charge. Actual provider usage is verified after generation.'}</p></div></div>
  <div className="flex items-start gap-3 border-t border-border pt-3"><Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"/><div><p className="text-xs font-semibold">{duration} seconds output length</p><p className="mt-1 text-xs text-muted-foreground">Processing time varies by model and provider load; no guaranteed completion time.</p></div></div>
 </aside>;
}
