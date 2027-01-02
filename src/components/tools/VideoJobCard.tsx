'use client';

import {useState} from 'react';
import {CheckCircle2, CircleAlert, Download, Film, Loader2, RefreshCw, Copy} from 'lucide-react';
import {mediaContentUrl} from './MediaStudioControls';
import {videoPhaseState} from '@/lib/video-studio-workflow';

export type VideoJob = {
  id:string;status:string;model:string;prompt:string;config:Record<string,unknown>;
  error:string|null;creditsCharged:number;createdAt:string;completedAt:string|null;downloadUrl:string|null;
  mediaAssetId?:string|null;
};
const stages:Record<string,{label:string;detail:string}>={
  queued:{label:'Queued',detail:'Waiting for the generator.'},
  submitted:{label:'Submitted',detail:'Your request has been accepted.'},
  processing:{label:'Creating video',detail:'The model is working on your scene.'},
  downloading:{label:'Preparing file',detail:'Retrieving the completed video.'},
  storing:{label:'Saving privately',detail:'Preparing your video for your Library.'},
  ready:{label:'Ready',detail:'Your video is complete.'},
  failed:{label:'Failed',detail:'The video could not be completed.'},
  cancelled:{label:'Cancelled',detail:'This video job was cancelled.'},
  expired:{label:'Expired',detail:'This video job expired.'},
};
export function videoStage(status:string){return stages[status]??{label:status,detail:'Check the job status for updates.'};}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function readyVideoAssetId(job:Pick<VideoJob,'status'|'mediaAssetId'>){
  return job.status==='ready'&&typeof job.mediaAssetId==='string'&&UUID.test(job.mediaAssetId)?job.mediaAssetId:null;
}

function PrivateVideoPreview({assetId}:{assetId:string}){
  const [failed,setFailed]=useState(false);
  if(failed)return <div role="status" className="grid min-h-40 place-items-center bg-muted/50 p-4 text-center text-sm text-muted-foreground"><div><Film className="mx-auto mb-2 h-7 w-7"/><p>Video preview unavailable</p><button type="button" className="btn-ghost mt-2 text-xs" onClick={()=>setFailed(false)}>Retry preview</button></div></div>;
  return <video className="max-h-[480px] w-full bg-black object-contain" controls playsInline preload="metadata" aria-label="Generated video preview" src={mediaContentUrl(assetId)} onError={()=>setFailed(true)}/>;
}
export function VideoJobCard({job,active,onCheck,onReuse,reuseDisabled}:{job:VideoJob;active:boolean;onCheck:()=>void;onReuse?:()=>void;reuseDisabled?:boolean}){
  const stage=videoStage(job.status),assetId=readyVideoAssetId(job);
  const config=job.config??{};
  const options=[typeof config.duration==='number'&&config.duration>0?config.duration+' seconds':null,typeof config.resolution==='string'?config.resolution:null,typeof config.aspect_ratio==='string'?config.aspect_ratio:null].filter(Boolean);
  const failed=['failed','cancelled','expired'].includes(job.status);
  return <article className="min-w-0 overflow-hidden rounded-2xl border border-border bg-background">
    {assetId?<div className="bg-muted/60"><PrivateVideoPreview key={assetId} assetId={assetId}/></div>:<div className="flex min-h-36 flex-col items-center justify-center gap-2 bg-gradient-to-br from-primary/5 to-muted/50 p-5 text-center">
      <span className={'grid h-12 w-12 place-items-center rounded-2xl '+(failed?'bg-danger/10 text-danger':'bg-primary/10 text-primary')}>{active?<Loader2 className="h-6 w-6 animate-spin"/>:failed?<CircleAlert className="h-6 w-6"/>:<Film className="h-6 w-6"/>}</span>
      <span className="text-sm font-semibold">{stage.label}</span>
      <span className="max-w-xs text-xs text-muted-foreground">{job.status==='ready'?'The saved video file is unavailable. Check your Library.':stage.detail}</span>
      {active&&<progress aria-label="Video generation in progress" className="h-1.5 w-32 max-w-full accent-primary"/>}
    </div>}
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold '+(failed?'bg-danger/10 text-danger':'bg-primary/10 text-foreground')}>
          {job.status==='ready'?<CheckCircle2 className="h-3.5 w-3.5"/>:active?<Loader2 className="h-3.5 w-3.5 animate-spin"/>:failed?<CircleAlert className="h-3.5 w-3.5"/>:null}{stage.label}
        </span>
        <button type="button" className="btn-ghost text-xs" onClick={onCheck} disabled={!active}><RefreshCw className="h-3.5 w-3.5"/>Check status</button>
      </div>
      {(active||job.status==='ready')&&<ol aria-label="Video processing stages" className="grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-muted/20 p-2 sm:grid-cols-6">{videoPhaseState(job.status).map(phase=><li key={phase.id} aria-current={phase.current?'step':undefined} className={'rounded-lg px-1 py-2 text-center text-[10px] font-medium '+(phase.current?'bg-primary/10 text-foreground ring-1 ring-primary/40':'text-muted-foreground')}>{phase.label}{phase.current&&<span className="sr-only"> (current stage)</span>}</li>)}</ol>}
      <p className="break-all text-xs font-semibold text-muted-foreground">{job.model}</p>
      <p dir="auto" className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">{job.prompt}</p>
      {options.length>0&&<div className="flex flex-wrap gap-1.5">{options.map((item,i)=><span key={i} className="rounded-full bg-muted px-2 py-1 text-[11px] text-muted-foreground">{item}</span>)}</div>}
      {assetId&&<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"><span className="text-xs text-muted-foreground">Credits charged: {job.creditsCharged}</span><a className="btn-outline text-xs" href={mediaContentUrl(assetId,true)} download><Download className="h-4 w-4"/>Download video</a></div>}
      {onReuse&&<button type="button" className="btn-outline text-xs" disabled={reuseDisabled} onClick={onReuse}><Copy className="h-3.5 w-3.5"/>Use again</button>}
      {job.error&&<p role="alert" className="break-words rounded-xl bg-danger/10 p-3 text-xs text-danger">{job.error}</p>}
    </div>
  </article>;
}
