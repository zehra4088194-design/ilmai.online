'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Film, ImagePlus, Loader2, RefreshCw, Sparkles, WandSparkles, SlidersHorizontal, CircleAlert, Volume2, VolumeX } from 'lucide-react';
import { api } from '@/lib/client-api';
import { useApp } from '@/components/chat/AppShell';
import { useToast } from '@/components/providers';
import { AttachmentPicker } from '@/components/AttachmentPicker';
import { ModelPicker, MediaChoice, RatioPicker } from './MediaStudioControls';
import { VideoJobCard, type VideoJob } from './VideoJobCard';
import { VideoTemplateLibrary, VideoModelCompare, VideoEstimate } from './VideoCreativeControls';
import { FreeVideoPromptBuilder, LocalVideoBrandKit } from './VideoPromptTools';
import { appendVideoPrompt, reuseVideoDraft, type VideoModel } from '@/lib/video-studio-workflow';
import type { Attachment } from '@/lib/attachment-validation';

type VideoTemplate = {id:string;title:string;templatePrompt:string;altText:string;url:string};
const ACTIVE = new Set(['queued','submitted','processing','downloading','storing']);

export function VideoTool() {
  const { refreshMe, user } = useApp();
  const toast = useToast();
  const [provider,setProvider] = useState('');
  const [generationEnabled,setGenerationEnabled] = useState(false);
  const [previewOnly,setPreviewOnly] = useState(false);
  const [models,setModels] = useState<VideoModel[]>([]);
  const [templates,setTemplates] = useState<VideoTemplate[]>([]);
  const [modelId,setModelId] = useState('auto');
  const [prompt,setPrompt] = useState('');
  const [duration,setDuration] = useState(5);
  const [aspectRatio,setAspectRatio] = useState('16:9');
  const [resolution,setResolution] = useState('');
  const [generateAudio,setGenerateAudio] = useState(true);
  const [frame,setFrame] = useState<Attachment[]>([]);
  const [uploading,setUploading] = useState(false);
  const [jobs,setJobs] = useState<VideoJob[]>([]);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [creditsPerSecond,setCreditsPerSecond] = useState(0);
  const [maxDuration,setMaxDuration] = useState(30);
  const [workflowNotice,setWorkflowNotice] = useState('');
  const promptRef=useRef<HTMLTextAreaElement>(null);

  const selected = useMemo(() => models.find((model)=>model.id===modelId) ?? null,[models,modelId]);
  const requiresQuote=provider==='openrouter';
  const optionKey=[duration,resolution,generateAudio].join('|');
  const availableQuotes=(modelId==='auto'?models.filter(m=>m.supportedAspectRatios.includes(aspectRatio)):[selected]).flatMap(m=>m?.reservationByOptions?.[optionKey]===undefined?[]:[m.reservationByOptions[optionKey]]);
  const reservation=requiresQuote?(availableQuotes.length?Math.min(...availableQuotes):undefined):(creditsPerSecond>0?creditsPerSecond*duration:undefined);
  const choices = useMemo(() => modelId==='auto'
    ? {
        durations:[...new Set(models.flatMap((model)=>model.supportedDurations))].sort((a,b)=>a-b).filter((n)=>n<=maxDuration),
        ratios:[...new Set(models.flatMap((model)=>model.supportedAspectRatios))],
        resolutions:[...new Set(models.flatMap((model)=>model.supportedResolutions))],
        audio:models.some((model)=>model.generateAudio),
        frame:models.some((model)=>model.supportedFrameImages.includes('first_frame')),
      }
    : {
        durations:selected?.supportedDurations.filter((n)=>n<=maxDuration) ?? [],
        ratios:selected?.supportedAspectRatios ?? [],
        resolutions:selected?.supportedResolutions ?? [],
        audio:!!selected?.generateAudio,
        frame:!!selected?.supportedFrameImages.includes('first_frame'),
      },[modelId,models,selected,maxDuration]);

  useEffect(() => {
    if (choices.durations.length && !choices.durations.includes(duration)) setDuration(choices.durations[0]);
    if (choices.ratios.length && !choices.ratios.includes(aspectRatio)) setAspectRatio(choices.ratios[0]);
    else if (!choices.ratios.length && aspectRatio) setAspectRatio('');
    if (choices.resolutions.length && !choices.resolutions.includes(resolution)) setResolution(choices.resolutions[0]);
    else if (!choices.resolutions.length && resolution) setResolution('');
    if (!choices.audio && generateAudio) setGenerateAudio(false);
    if (!choices.frame && frame.length) setFrame([]);
  }, [choices, duration, aspectRatio, resolution, generateAudio, frame]);

  const loadJobs = useCallback(async () => {
    const result = await api<{jobs:VideoJob[]}>('/api/generate/video','GET');
    setJobs(result.jobs ?? []);
  },[]);

  const loadModels = useCallback(async () => {
    setGenerationEnabled(false);
    const [result,creativeData] = await Promise.all([
      api<{models:VideoModel[];creditsPerSecond:number;maxDuration:number;defaultModel:string|null;provider:string;generationEnabled:boolean;previewOnly?:boolean;pilot?:boolean}>('/api/models/videos','GET'),
      api<{creatives:VideoTemplate[]}>('/api/creatives?location=video_template','GET').catch(()=>({creatives:[]})),
    ]);
    setTemplates(creativeData.creatives??[]);
    setModels(result.models);
    setProvider(result.provider);
    setGenerationEnabled(result.generationEnabled===true);
    setPreviewOnly(result.previewOnly===true);
    setCreditsPerSecond(result.creditsPerSecond);
    setMaxDuration(result.maxDuration);
    const defaultId = result.defaultModel && result.models.some((model)=>model.id===result.defaultModel) ? result.defaultModel : 'auto';
    setModelId((current)=>current==='auto'||result.models.some((model)=>model.id===current)?current:defaultId);
    const first = result.models.find((model)=>model.id===defaultId) ?? result.models[0];
    const allowedDuration = first?.supportedDurations.find((n)=>n<=result.maxDuration) ?? 5;
    setDuration((current)=>first?.supportedDurations.includes(current)&&current<=result.maxDuration?current:allowedDuration);
    setAspectRatio((current)=>first?.supportedAspectRatios.includes(current)?current:first?.supportedAspectRatios[0]??'16:9');
    setResolution((current)=>first?.supportedResolutions.includes(current)?current:first?.supportedResolutions[0]??'');
    setGenerateAudio(false);
    if (first?.reservationByOptions) {
      const initial=Object.entries(first.reservationByOptions).sort((a,b)=>a[1]-b[1])[0]?.[0]?.split('|');
      if(initial){setDuration(Number(initial[0]));setResolution(initial[1]);setGenerateAudio(initial[2]==='true');}
    }
  },[]);

  const pollJob = useCallback(async (id:string) => {
    try {
      const result = await api<{job:VideoJob}>('/api/generate/video/'+id,'GET');
      setJobs((current)=>current.map((job)=>job.id===id?result.job:job));
      if(result.job.status==='ready') {
        refreshMe();
        toast('Your video is ready','ok');
      }
    } catch (e) {
      setError(e instanceof Error?e.message:'Could not refresh video status');
    }
  },[refreshMe,toast]);

  useEffect(()=>{
    Promise.all([loadModels(),loadJobs()])
      .catch((e)=>setError(e instanceof Error?e.message:'Could not load Video Studio'))
      .finally(()=>setLoading(false));
  },[loadModels,loadJobs]);

  useEffect(()=>{
    if(!jobs.some((job)=>ACTIVE.has(job.status))) return;
    const timer=setInterval(()=>{
      for(const job of jobs) if(ACTIVE.has(job.status)) void pollJob(job.id);
    },30_000);
    return ()=>clearInterval(timer);
  },[jobs,pollJob]);

  async function generate() {
    if(!generationEnabled||busy||uploading||prompt.trim().length<3||reservation===undefined) return;
    setBusy(true);setError('');
    try {
      const result=await api<{job:VideoJob}>('/api/generate/video','POST',{
        requestId:crypto.randomUUID(),
        maxCredits:requiresQuote?reservation:undefined,
        prompt:prompt.trim(),
        model:modelId,
        duration,
        aspectRatio:aspectRatio||undefined,
        resolution:resolution||undefined,
        generateAudio:choices.audio?generateAudio:undefined,
        firstFrameAssetId:frame[0]?.asset_id,
      });
      setJobs((current)=>[result.job,...current]);
      setFrame([]);
      toast('Video job submitted. It will appear here when ready.','ok');
      void pollJob(result.job.id);
    } catch(e) {
      setError(e instanceof Error?e.message:'Video generation failed');
    } finally {setBusy(false);}
  }

  function insertPrompt(text:string){
    if(busy)return;
    const combined=appendVideoPrompt(prompt,text);
    if(combined===null){setWorkflowNotice('The combined prompt would exceed 6,000 characters. Shorten your text first.');return;}
    setPrompt(combined);setWorkflowNotice('Added to your prompt. Edit it before generating.');
  }
  function loadPreviousDraft(id:string){
    if(busy||uploading)return;
    // Only jobs from the already authenticated owned job list can populate the draft.
    const job=jobs.find(item=>item.id===id);
    if(!job)return;
    const draft=reuseVideoDraft(job,models,requiresQuote,creditsPerSecond,maxDuration);
    if(!draft){setWorkflowNotice('This previous prompt cannot be reused.');return;}
    setPrompt(draft.prompt);setModelId(draft.modelId);
    if(draft.settings){
      setDuration(draft.settings.duration);setAspectRatio(draft.settings.aspectRatio);
      setResolution(draft.settings.resolution);setGenerateAudio(draft.settings.generateAudio);
    }
    // Never automatically replay an old reference asset or a provider payload.
    setFrame([]);setError('');
    setWorkflowNotice('Draft loaded. '+(draft.changed?'Some settings are no longer available; review the current options. ':'Review the settings. ')+(draft.referenceNotCopied||frame.length?'Reattach a reference image if needed. ':'')+'Nothing has been submitted or charged.');
    promptRef.current?.focus();
  }

  if(loading) return <div role="status" className="card flex items-center justify-center gap-3 p-8 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin text-primary"/>Loading video models…</div>;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <header className="rounded-3xl border border-border bg-gradient-to-br from-primary/10 via-card to-card p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary"><Film className="h-6 w-6"/></div>
            <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[.16em] text-muted-foreground">Create with ilmAI</p><h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Video Studio</h2><p className="mt-1 text-sm text-muted-foreground">Turn a moment of imagination into motion.</p></div>
          </div>
          <button type="button" className="btn-outline text-xs" disabled={busy} onClick={()=>Promise.all([loadModels(),loadJobs()]).catch((e)=>setError(e.message))}><RefreshCw className="h-3.5 w-3.5"/>Refresh models and jobs</button>
        </div>
      </header>

      <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5 rounded-3xl border border-border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2"><WandSparkles className="h-5 w-5 text-primary"/><h3 className="text-lg font-bold">Your scene</h3></div>
          <label className="block space-y-2 text-sm font-semibold">Describe the video
            <textarea ref={promptRef} className="input min-h-40 resize-y leading-relaxed" disabled={busy} dir="auto" maxLength={6000} value={prompt} onChange={(e)=>setPrompt(e.target.value)} placeholder="Picture the scene… Describe camera movement, subject action, light, style and mood."/>
            <span className="block text-right text-[11px] font-normal text-muted-foreground">{prompt.length.toLocaleString()} / 6,000</span>
          </label>
          {choices.frame&&<div className="space-y-2">
            <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">First-frame image <span className="font-normal text-muted-foreground">· optional</span></p><span className="text-xs text-muted-foreground">{frame.length}/1</span></div>
            <div className="rounded-2xl border border-dashed border-border bg-muted/20 p-3">
              <AttachmentPicker compact value={frame} onChange={(items)=>setFrame(items.slice(0,1))} disabled={busy} onUploadingChange={setUploading}
                renderTrigger={(open,disabled)=><button type="button" disabled={disabled||frame.length>=1} onClick={open} className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-card"><ImagePlus className="h-5 w-5"/></span><span className="min-w-0"><span className="block text-sm font-semibold">Choose opening image</span><span className="block text-xs text-muted-foreground">Choose from your device or drop here</span></span></button>}/>
            </div><p className="text-[11px] text-muted-foreground">A compatible model can use this image as the exact opening frame.</p>
          </div>}
          <VideoTemplateLibrary templates={templates} onInsert={insertPrompt} disabled={busy}/>
          <FreeVideoPromptBuilder prompt={prompt} onChange={setPrompt} disabled={busy}/>
          <LocalVideoBrandKit key={user.id} accountId={user.id} onInsert={insertPrompt} disabled={busy}/>
          {workflowNotice&&<p role="status" className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">{workflowNotice}</p>}
          <div className="flex items-start gap-3 rounded-2xl bg-muted/30 p-3"><Film className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"/><p className="text-xs leading-relaxed text-muted-foreground">Video generation runs in the background. You can keep working while your job completes.</p></div>
        </div>

        <div className="min-w-0 space-y-5 rounded-3xl border border-border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2"><SlidersHorizontal className="h-5 w-5 text-primary"/><h3 className="text-lg font-bold">Video settings</h3></div>
          <ModelPicker label="Video model" mediaKind="video" models={[{id:'auto',name:'Auto · compatible model',description:'',provider:provider==='openrouter'?'OpenRouter':'Video'},...models]} value={modelId} onChange={setModelId} disabled={busy||!models.length}/>
          <VideoModelCompare models={models} settings={{duration,aspectRatio,resolution,generateAudio}} requiresQuote={requiresQuote} creditsPerSecond={creditsPerSecond} maxDuration={maxDuration} modelId={modelId} onSelect={setModelId} disabled={busy}/>
          {selected&&<p className="text-xs leading-relaxed text-muted-foreground">{selected.description||selected.id}</p>}
          {!models.length&&<p role="status" className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">No video models are currently available to your account.</p>}
          {choices.durations.length>0&&<MediaChoice label="Duration" options={choices.durations.map(String)} value={String(duration)} onChange={v=>setDuration(Number(v))} disabled={busy} format={v=>v+' seconds'}/>}
          {choices.ratios.length>0&&<RatioPicker options={choices.ratios} value={aspectRatio} onChange={setAspectRatio} disabled={busy} allowDefault={false}/>}
          {choices.resolutions.length>0&&<MediaChoice label="Resolution" options={choices.resolutions} value={resolution} onChange={setResolution} disabled={busy}/>}
          {choices.audio&&<button type="button" role="switch" aria-checked={generateAudio} aria-label="Generate audio where supported" disabled={busy} onClick={()=>setGenerateAudio(!generateAudio)} className="flex w-full items-center gap-3 rounded-2xl border border-border bg-background/60 p-3 text-left transition hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted">{generateAudio?<Volume2 className="h-5 w-5"/>:<VolumeX className="h-5 w-5"/>}</span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Generate audio</span><span className="block text-xs text-muted-foreground">Where supported by the model</span></span>
            <span aria-hidden="true" className={'flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition '+(generateAudio?'bg-primary':'bg-muted-foreground/30')}><span className={'h-5 w-5 rounded-full bg-card shadow-sm transition-transform '+(generateAudio?'translate-x-5':'translate-x-0')}/></span>
          </button>}
          <div className="space-y-3 border-t border-border pt-4">
            <VideoEstimate reservation={reservation} previewOnly={previewOnly} duration={duration}/>
            {!generationEnabled&&<p role="status" className="rounded-xl bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">{previewOnly?'Admin catalogue preview: admin accounts (including FREE) cannot submit paid media requests. A non-admin paid-plan account must be used after paid launch or a designated pilot is explicitly enabled.':'Paid media generation is disabled. Model availability alone does not grant paid access.'}</p>}
            {error&&<div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/10 p-3 text-sm text-danger"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/><span className="break-words">{error}</span></div>}
            <button type="button" className="btn-primary w-full !rounded-2xl !py-3.5 text-sm" disabled={!generationEnabled||busy||uploading||!models.length||prompt.trim().length<3||!choices.durations.length||reservation===undefined} onClick={generate}>
              {busy?<Loader2 className="h-5 w-5 animate-spin"/>:<Sparkles className="h-5 w-5"/>}{busy?'Submitting…':'Generate video'}
            </button>
          </div>
        </div>
      </section>

      <section className="min-w-0 space-y-4 rounded-3xl border border-border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold">Your video jobs</h3><p className="mt-1 text-xs text-muted-foreground">Active jobs refresh automatically about every 30 seconds.</p></div>{jobs.length>0&&<span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">{jobs.length} {jobs.length===1?'video':'videos'}</span>}</div>
        {jobs.length===0?<div className="grid min-h-48 place-items-center rounded-2xl border border-dashed border-border bg-muted/20 p-6 text-center"><div><span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary"><Film className="h-7 w-7"/></span><p className="font-semibold">Your story starts here</p><p className="mt-1 text-sm text-muted-foreground">Generate a video to see it in your collection.</p></div></div>:
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{jobs.map(job=><VideoJobCard key={job.id} job={job} active={ACTIVE.has(job.status)} onCheck={()=>pollJob(job.id)} onReuse={()=>loadPreviousDraft(job.id)} reuseDisabled={busy||uploading}/>)}</div>}
      </section>
    </div>
  );
}
