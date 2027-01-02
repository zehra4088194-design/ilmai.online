'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ImageIcon, Search, Sparkles, Download, Expand, Loader2, X } from 'lucide-react';

type MediaModel = {id:string;name:string;description:string;provider?:string};

export function providerName(model:MediaModel){
  return model.provider?.replace(/^OpenRouter\s*[/·]\s*/i,'') || model.id.split('/')[0] || 'Image model';
}
export function filterMediaModels<T extends MediaModel>(models:readonly T[],query:string):T[]{
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter(model=>words.every(word=>[model.name,model.id,providerName(model)].join(' ').toLowerCase().includes(word)));
}
export function ratioPreview(ratio:string){
  const [w,h]=ratio.split(':').map(Number);
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return {width:24,height:24};
  const scale=28/Math.max(w,h);
  return {width:Math.max(10,w*scale),height:Math.max(10,h*scale)};
}
export function ModelPicker({models,value,onChange,disabled,loading,label='Image model',mediaKind='image'}:{
  models:readonly MediaModel[];value:string;onChange:(value:string)=>void;disabled?:boolean;loading?:boolean;label?:string;mediaKind?:'image'|'video';
}){
  const uid=useId(),trigger=useRef<HTMLButtonElement>(null),search=useRef<HTMLInputElement>(null),root=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false),[query,setQuery]=useState('');
  const selected=models.find(m=>m.id===value);
  const filtered=useMemo(()=>filterMediaModels(models,query),[models,query]);
  const unavailable=disabled||loading||!models.length;
  function close(restore=true){setOpen(false);setQuery('');if(restore)trigger.current?.focus();}
  useEffect(()=>{if(open&&!unavailable)search.current?.focus();},[open,unavailable]);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node)){setOpen(false);setQuery('')}};
    document.addEventListener('pointerdown',outside);
    return()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  return <div ref={root} className="min-w-0 space-y-2" onKeyDown={e=>{if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();close();}}}>
    <span id={uid+'-label'} className="text-sm font-semibold">{label}</span>
    <button ref={trigger} type="button" aria-labelledby={uid+'-label '+uid+'-value'} aria-expanded={open&&!unavailable} aria-controls={uid+'-panel'} disabled={unavailable}
      className="flex w-full min-w-0 items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3 text-left transition hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      onClick={()=>{if(open)close();else{setQuery('');setOpen(true);}}}>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Sparkles aria-hidden="true" className="h-5 w-5"/></span>
      <span id={uid+'-value'} className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{loading?'Loading models…':selected?.name||'Choose a model'}</span><span className="block truncate text-xs text-muted-foreground">{selected?providerName(selected):'Available '+mediaKind+' models'}</span></span>
      <ChevronDown aria-hidden="true" className={'h-4 w-4 shrink-0 text-muted-foreground transition '+(open&&!unavailable?'rotate-180':'')}/>
    </button>
    {open&&!unavailable&&<div id={uid+'-panel'} className="rounded-2xl border border-border bg-card p-2 shadow-lg">
      <label className="flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-2.5"><Search aria-hidden="true" className="h-4 w-4 text-muted-foreground"/><input ref={search} aria-label={'Search '+mediaKind+' models'} className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search models or providers" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div className="mt-2 max-h-64 space-y-1 overflow-y-auto overscroll-contain" role="group" aria-label="Available models">
        {filtered.map(model=><button key={model.id} type="button" aria-pressed={model.id===value} onClick={()=>{onChange(model.id);close()}} className={'flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring '+(model.id===value?'bg-primary/10 text-foreground':'hover:bg-muted')}>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-border bg-background"><ImageIcon aria-hidden="true" className="h-4 w-4"/></span>
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{model.name}</span><span className="block truncate text-xs text-muted-foreground">{providerName(model)}</span></span>
          {model.id===value&&<Check aria-hidden="true" className="h-4 w-4 shrink-0 text-primary"/>}
        </button>)}
        {!filtered.length&&<p role="status" className="p-4 text-center text-sm text-muted-foreground">No matching models.</p>}
      </div>
    </div>}
  </div>;
}

const ratioLabels:Record<string,string>={'1:1':'Square','16:9':'Wide','9:16':'Portrait','3:2':'Landscape','2:3':'Portrait','4:3':'Landscape','3:4':'Portrait','5:4':'Landscape','4:5':'Portrait'};
export function RatioPicker({options,value,onChange,disabled,allowDefault=true}:{
  options:readonly string[];value:string;onChange:(value:string)=>void;disabled?:boolean;allowDefault?:boolean;
}){
  return <fieldset className="min-w-0 space-y-2" disabled={disabled}>
    <legend className="text-sm font-semibold">Aspect ratio</legend>
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {allowDefault&&<button type="button" aria-pressed={value===''} onClick={()=>onChange('')} className={'flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 '+(value===''?'border-primary bg-primary/10':'border-border bg-card hover:bg-muted')}><span aria-hidden="true" className="grid h-8 place-items-center"><Sparkles className="h-5 w-5"/></span><span>Auto</span></button>}
      {options.map(ratio=><button key={ratio} type="button" aria-label={ratio+' '+(ratioLabels[ratio]||'Aspect ratio')} aria-pressed={ratio===value} onClick={()=>onChange(ratio)}
        className={'flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 '+(value===ratio?'border-primary bg-primary/10':'border-border bg-card hover:bg-muted')}>
        <span aria-hidden="true" className="grid h-8 place-items-center"><span className="rounded-[3px] border-2 border-current bg-foreground/[.04]" style={ratioPreview(ratio)}/></span><span>{ratio}</span><span className="text-[10px] font-normal leading-none text-muted-foreground">{ratioLabels[ratio]||'Custom'}</span>
      </button>)}
    </div>
  </fieldset>;
}
export function MediaChoice({label,options,value,onChange,disabled,allowDefault=false,format=(v:string)=>v}:{
  label:string;options:readonly string[];value:string;onChange:(value:string)=>void;disabled?:boolean;allowDefault?:boolean;format?:(value:string)=>string;
}){
  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    <legend className="text-sm font-semibold">{label}</legend><div className="flex flex-wrap gap-2">
      {[...(allowDefault?['']:[]),...options].map(option=><button key={option} type="button" aria-pressed={value===option} onClick={()=>onChange(option)} className={'min-h-[40px] rounded-xl border px-3 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 '+(option===value?'border-primary bg-primary/10':'border-border bg-card hover:bg-muted')}>{option===''?'Auto':format(option)}</button>)}
    </div>
  </fieldset>;
}

type GalleryAsset={id:string;mime:string;sizeBytes:number;createdAt:string};
export function mediaContentUrl(id:string,download=false){
  return '/api/media/'+encodeURIComponent(id)+'/content'+(download?'?download=1':'');
}
function GalleryImage({asset,className}:{asset:GalleryAsset;className:string}){
  const [failed,setFailed]=useState(false);
  return failed?<div role="status" className={'grid place-items-center bg-muted p-4 text-center text-xs text-muted-foreground '+className}><div><ImageIcon className="mx-auto mb-2 h-7 w-7"/><p>Preview unavailable</p><button type="button" className="btn-ghost mt-1 text-xs" onClick={()=>setFailed(false)}>Retry preview</button></div></div>:
    // Authenticated, same-origin image content; never expose a storage-provider URL.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={mediaContentUrl(asset.id)} alt="Generated image" loading="lazy" className={className} onError={()=>setFailed(true)}/>;
}
export function GeneratedImageGallery({assets,busy}:{assets:readonly GalleryAsset[];busy:boolean}){
  const [preview,setPreview]=useState<GalleryAsset|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{if(preview&&!dialog.current?.open)dialog.current?.showModal();},[preview]);
  function close(){dialog.current?.close();setPreview(null);}
  return <section className="min-w-0 space-y-4 rounded-3xl border border-border bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Your creations</h3><p className="mt-1 text-xs text-muted-foreground">Generated images are saved to your private Library.</p></div>{assets.length>0&&<span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">{assets.length} {assets.length===1?'image':'images'}</span>}</div>
    {busy&&<div role="status" className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4"><Loader2 className="h-6 w-6 animate-spin text-primary"/><div><p className="text-sm font-semibold">Creating your image…</p><p className="text-xs text-muted-foreground">It will appear here when ready.</p></div></div>}
    {!busy&&!assets.length&&<div className="grid min-h-48 place-items-center rounded-2xl border border-dashed border-border bg-muted/20 p-6 text-center"><div><span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary"><ImageIcon className="h-7 w-7"/></span><p className="font-semibold">A canvas for your imagination</p><p className="mt-1 text-sm text-muted-foreground">Generate your first image to start your collection.</p></div></div>}
    {assets.length>0&&<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {assets.map(asset=><article key={asset.id} className="group min-w-0 overflow-hidden rounded-2xl border border-border bg-background">
        <div className="relative bg-muted/60"><GalleryImage asset={asset} className="aspect-[4/3] w-full object-contain"/><button type="button" className="absolute bottom-2 right-2 grid h-10 w-10 place-items-center rounded-xl border border-border bg-card/95 text-foreground shadow-sm transition hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Preview generated image" onClick={()=>setPreview(asset)}><Expand className="h-4 w-4"/></button></div>
        <div className="flex flex-wrap items-center justify-between gap-2 p-3"><div><p className="text-xs font-semibold">{asset.mime.replace(/^image\//,'').toUpperCase()}</p><p className="text-[11px] text-muted-foreground">{(asset.sizeBytes/1024/1024).toFixed(1)} MB</p></div><a className="btn-outline text-xs" href={mediaContentUrl(asset.id,true)} download><Download className="h-4 w-4"/>Download</a></div>
      </article>)}
    </div>}
    {preview&&<dialog ref={dialog} aria-labelledby={titleId} onCancel={()=>setPreview(null)} onClose={()=>setPreview(null)}
      className="m-auto w-[min(94vw,64rem)] max-w-none rounded-2xl border border-border bg-card p-0 text-foreground shadow-2xl backdrop:bg-black/70">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3 sm:p-4"><h4 id={titleId} className="text-sm font-semibold">Image preview</h4><div className="flex items-center gap-2"><a className="btn-outline text-xs" href={mediaContentUrl(preview.id,true)} download><Download className="h-4 w-4"/>Download</a><button type="button" aria-label="Close image preview" onClick={close} className="btn-ghost h-10 w-10 !p-0"><X className="h-5 w-5"/></button></div></div>
      <GalleryImage key={preview.id} asset={preview} className="max-h-[72vh] w-full object-contain"/>
    </dialog>}
  </section>;
}
