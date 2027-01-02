'use client';
import {useEffect,useState} from 'react';
import {ChevronDown,Palette,WandSparkles} from 'lucide-react';
import {brandKitPrompt,brandKitStorageKey,EMPTY_BRAND_KIT,EMPTY_PROMPT_DETAILS,sanitizeBrandKit,structuredVideoPrompt,type BrandKit,type PromptDetails} from '@/lib/video-studio-workflow';

const FIELDS:{key:keyof PromptDetails;label:string;placeholder:string}[]=[
 {key:'action',label:'Subject action',placeholder:'What should move or happen?'},
 {key:'camera',label:'Camera movement',placeholder:'Slow push-in, tracking shot…'},
 {key:'lighting',label:'Lighting & atmosphere',placeholder:'Soft daylight, golden hour…'},
 {key:'style',label:'Visual style',placeholder:'Documentary, animation, realistic…'},
 {key:'ending',label:'Closing frame',placeholder:'A hero shot, a wide reveal…'},
];
export function FreeVideoPromptBuilder({prompt,onChange,disabled}:{prompt:string;onChange:(value:string)=>void;disabled?:boolean}){
 const [details,setDetails]=useState<PromptDetails>(EMPTY_PROMPT_DETAILS);
 const [undo,setUndo]=useState<{before:string;after:string}|null>(null);
 const preview=structuredVideoPrompt(prompt,details);
 const hasDetails=Object.values(details).some(v=>v.trim());
 function apply(){if(disabled||!preview||!hasDetails||preview===prompt)return;setUndo({before:prompt,after:preview});onChange(preview);setDetails(EMPTY_PROMPT_DETAILS)}
 return <details className="group rounded-2xl border border-border bg-background/60 p-3">
  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-center gap-2"><WandSparkles className="h-4 w-4 text-primary"/>Prompt builder</span><span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">Free <ChevronDown className="h-4 w-4 transition group-open:rotate-180"/></span></summary>
  <p className="mt-2 text-xs text-muted-foreground">Organize your own ideas into a detailed prompt. This runs on your device, uses no AI and costs no credits.</p>
  <fieldset disabled={disabled} className="mt-3 grid gap-2 sm:grid-cols-2">
   {FIELDS.map(({key,label,placeholder})=><label key={key} className="space-y-1 text-xs font-semibold">{label}<input className="input !py-2 text-xs" maxLength={240} value={details[key]} placeholder={placeholder} onChange={e=>setDetails(current=>({...current,[key]:e.target.value}))}/></label>)}
  </fieldset>
  {hasDetails&&(preview===null?<p role="alert" className="mt-3 text-xs text-danger">The combined prompt would exceed 6,000 characters. Shorten your text first.</p>:<div className="mt-3 rounded-xl border border-border bg-card p-3"><p className="text-xs font-semibold">Preview before applying</p><p dir="auto" className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{preview}</p></div>)}
  <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-outline text-xs" disabled={disabled||!hasDetails||!preview||preview===prompt} onClick={apply}>Apply to prompt</button><button type="button" className="btn-ghost text-xs" disabled={disabled||!undo||prompt!==undo.after} onClick={()=>{if(undo&&prompt===undo.after){onChange(undo.before);setUndo(null)}}}>Undo last apply</button></div>
 </details>;
}

export function LocalVideoBrandKit({accountId,onInsert,disabled}:{accountId:string;onInsert:(value:string)=>void;disabled?:boolean}){
 const [kit,setKit]=useState<BrandKit>(EMPTY_BRAND_KIT);
 const [loaded,setLoaded]=useState(false);
 const [notice,setNotice]=useState('');
 const key=brandKitStorageKey(accountId);
 useEffect(()=>{
  setLoaded(false);setNotice('');setKit(EMPTY_BRAND_KIT);
  if(key){try{const raw=localStorage.getItem(key);if(raw)setKit(sanitizeBrandKit(JSON.parse(raw)))}catch{setNotice('Saved brand kit could not be loaded. You can enter it again.')}}
  setLoaded(true);
 },[key]);
 const colorsValid=[kit.primary,kit.secondary].every(v=>!v.trim()||/^#[0-9a-f]{6}$/i.test(v.trim()));
 const brandedPrompt=brandKitPrompt(kit);
 function save(){
  if(!loaded||!key||!colorsValid)return;
  const safe=sanitizeBrandKit(kit);
  try{localStorage.setItem(key,JSON.stringify(safe));setKit(safe);setNotice('Brand kit saved on this browser for your account.')}catch{setNotice('Could not save on this browser.')}
 }
 function clear(){
  if(!loaded||!key)return;
  try{localStorage.removeItem(key);setKit(EMPTY_BRAND_KIT);setNotice('Saved brand kit cleared.')}catch{setNotice('Could not clear the saved kit.')}
 }
 function update(field:keyof BrandKit,value:string){setKit(v=>({...v,[field]:value}));setNotice('')}
 return <details className="group rounded-2xl border border-border bg-background/60 p-3">
  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-center gap-2"><Palette className="h-4 w-4 text-primary"/>My brand kit</span><ChevronDown className="h-4 w-4 text-muted-foreground transition group-open:rotate-180"/></summary>
  <p className="mt-2 text-xs text-muted-foreground">Local to this browser and this account. Save only public-facing brand details, not private information, passwords or files.</p>
  <fieldset disabled={disabled||!loaded||!key} className="mt-3 grid gap-2 sm:grid-cols-2">
   <label className="space-y-1 text-xs font-semibold sm:col-span-2">Brand name<input className="input !py-2 text-xs" maxLength={80} value={kit.name} onChange={e=>update('name',e.target.value)} placeholder="Brand or project"/></label>
   <label className="space-y-1 text-xs font-semibold">Primary color (hex)<input className="input !py-2 text-xs" maxLength={7} value={kit.primary} onChange={e=>update('primary',e.target.value)} placeholder="#2255AA"/></label>
   <label className="space-y-1 text-xs font-semibold">Secondary color (hex)<input className="input !py-2 text-xs" maxLength={7} value={kit.secondary} onChange={e=>update('secondary',e.target.value)} placeholder="#FFAA33"/></label>
   <label className="space-y-1 text-xs font-semibold sm:col-span-2">Tone<input className="input !py-2 text-xs" maxLength={160} value={kit.tone} onChange={e=>update('tone',e.target.value)} placeholder="Warm, premium, playful…"/></label>
   <label className="space-y-1 text-xs font-semibold sm:col-span-2">Desired CTA<input className="input !py-2 text-xs" maxLength={160} value={kit.cta} onChange={e=>update('cta',e.target.value)} placeholder="Learn more, explore the collection…"/></label>
  </fieldset>
  {!colorsValid&&<p role="alert" className="mt-2 text-xs text-danger">Enter a six-digit hex color such as #2255AA.</p>}
  {notice&&<p role="status" className="mt-2 text-xs text-muted-foreground">{notice}</p>}
  <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-outline text-xs" disabled={disabled||!loaded||!key||!colorsValid} onClick={save}>Save on this browser</button><button type="button" className="btn-outline text-xs" disabled={disabled||!loaded||!key||!colorsValid||!brandedPrompt} onClick={()=>onInsert(brandedPrompt)}>Insert into prompt</button><button type="button" className="btn-ghost text-xs" disabled={disabled||!loaded||!key} onClick={clear}>Clear saved kit</button></div>
 </details>;
}
