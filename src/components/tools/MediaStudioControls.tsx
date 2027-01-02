'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ImageIcon, Search, Sparkles } from 'lucide-react';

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
export function ModelPicker({models,value,onChange,disabled,loading,label='Image model'}:{
  models:readonly MediaModel[];value:string;onChange:(value:string)=>void;disabled?:boolean;loading?:boolean;label?:string;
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
      <span id={uid+'-value'} className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{loading?'Loading models…':selected?.name||'Choose a model'}</span><span className="block truncate text-xs text-muted-foreground">{selected?providerName(selected):'Available image models'}</span></span>
      <ChevronDown aria-hidden="true" className={'h-4 w-4 shrink-0 text-muted-foreground transition '+(open&&!unavailable?'rotate-180':'')}/>
    </button>
    {open&&!unavailable&&<div id={uid+'-panel'} className="rounded-2xl border border-border bg-card p-2 shadow-lg">
      <label className="flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-2.5"><Search aria-hidden="true" className="h-4 w-4 text-muted-foreground"/><input ref={search} aria-label="Search image models" className="min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search models or providers" value={query} onChange={e=>setQuery(e.target.value)}/></label>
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
