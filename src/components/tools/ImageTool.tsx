'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ImagePlus, ImageIcon, Loader2, Sparkles, RefreshCw, WandSparkles, Plus, ChevronDown, CircleAlert, SlidersHorizontal } from 'lucide-react';
import { useApp } from '@/components/chat/AppShell';
import { useToast } from '@/components/providers';
import { api } from '@/lib/client-api';
import { AttachmentPicker } from '@/components/AttachmentPicker';
import { GeneratedImageGallery, MediaChoice, ModelPicker, RatioPicker } from './MediaStudioControls';
import type { Attachment } from '@/lib/attachment-validation';

type ParameterCatalog = string[];
type ImageModel = { reservationByOptions?:Record<string,number>; id: string; name: string; description: string; provider?: string; parameters: ParameterCatalog; inputModalities: string[]; parameterOptions?: { aspect_ratio?: string[]; resolution?: string[]; quality?: string[]; output_format?: string[]; n?: string[] }; parameterRanges?: { n?: { min: number; max: number; step: number } | null } };
type GeneratedAsset = { id: string; kind: string; mime: string; sizeBytes: number; createdAt: string; url: string };
type Template = { id: string; label: string; description: string; prompt: string };

const BUILT_IN_TEMPLATES: Template[] = [
  { id: 'classroom-illustration', label: 'Classroom illustration', description: 'Friendly educational artwork', prompt: 'Create a clean, friendly educational illustration for a classroom learning resource. Clear subject, simple composition, no text or watermark.' },
  { id: 'science-diagram', label: 'Science concept', description: 'A clear visual explanation', prompt: 'Create a scientifically accurate educational visual. Use a clear central subject, distinct visual parts, and a neat uncluttered composition. Do not add labels or words.' },
  { id: 'storybook', label: 'Storybook scene', description: 'Warm, child-friendly visual', prompt: 'Create a warm, imaginative storybook illustration with expressive characters, balanced composition, gentle lighting and age-appropriate detail.' },
  { id: 'poster-background', label: 'Poster background', description: 'A polished background without wording', prompt: 'Create a polished poster background with a clear focal area, generous empty space for later typography, high contrast and no lettering or watermark.' },
];

const ASPECT_RATIOS = ['1:1','3:2','2:3','4:3','3:4','16:9','9:16','5:4','4:5'];
const RESOLUTIONS = ['1K','2K','4K'];
const QUALITIES = ['low','medium','high'];
const FORMATS = ['png','jpeg','webp'] as const;

export function ImageTool() {
  const { refreshMe } = useApp();
  const toast = useToast();
  const [generationEnabled,setGenerationEnabled] = useState(false);
  const [previewOnly,setPreviewOnly] = useState(false);
  const [models, setModels] = useState<ImageModel[]>([]);
  const [modelId, setModelId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('');
  const [resolution, setResolution] = useState('');
  const [quality, setQuality] = useState('');
  const [outputFormat, setOutputFormat] = useState<(typeof FORMATS)[number]>('png');
  const [count, setCount] = useState(1);
  const [referenceImages, setReferenceImages] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [loadingModels, setLoadingModels] = useState(true);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState('');
  const [assets, setAssets] = useState<GeneratedAsset[]>([]);
  const [templates, setTemplates] = useState<Template[]>(BUILT_IN_TEMPLATES);
  const [error, setError] = useState('');

  const selectedModel = useMemo(() => models.find((model) => model.id === modelId) ?? null, [models, modelId]);
  const selectedReservation=selectedModel?.reservationByOptions?.[[(resolution||selectedModel?.parameterOptions?.resolution?.[0]||'default'),referenceImages.length].join('|')];
  const requiresQuote=!!selectedModel?.reservationByOptions;
  const supports = (key: string) => key === 'imageUrls'
    ? !!selectedModel?.inputModalities.includes('image')
    : !!selectedModel?.parameters.includes(key);

  const loadModels = useCallback(async () => {
    setLoadingModels(true); setGenerationEnabled(false); setError('');
    try {
      const [data,creativeData] = await Promise.all([
        api<{ models: ImageModel[]; generationEnabled:boolean; previewOnly?:boolean; pilot?:boolean }>('/api/models/images', 'GET'),
        api<{ creatives: {id:string;title:string;altText:string;templatePrompt:string;url:string}[] }>('/api/creatives?location=image_template','GET').catch(()=>({creatives:[]})),
      ]);
      setModels(data.models ?? []);
      setGenerationEnabled(data.generationEnabled===true);
      setPreviewOnly(data.previewOnly===true);
      setTemplates([
        ...BUILT_IN_TEMPLATES,
        ...creativeData.creatives.map((item)=>({
          id:item.id,label:item.title||'Custom template',
          description:item.altText||'Admin-provided image template',
          prompt:item.templatePrompt,
        })),
      ]);
      setModelId((current) => current && data.models.some((item) => item.id === current) ? current : data.models[0]?.id ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load image models');
    } finally { setLoadingModels(false); }
  }, []);

  useEffect(() => { loadModels(); }, [loadModels]);

  useEffect(() => {
    if (!selectedModel) return;
    const options = selectedModel?.parameterOptions;
    if (!supports('aspect_ratio')) setAspectRatio('');
    else setAspectRatio((current) => options?.aspect_ratio?.length && current && !options.aspect_ratio.includes(current) ? '' : current);
    if (!supports('resolution')) setResolution('');
    else setResolution((current) => options?.resolution?.length && current && !options.resolution.includes(current) ? '' : current);
    if (!supports('quality')) setQuality('');
    else setQuality((current) => options?.quality?.length && current && !options.quality.includes(current) ? '' : current);
    if (!supports('output_format')) setOutputFormat('png');
    else setOutputFormat((current) => options?.output_format?.length && !options.output_format.includes(current) ? options.output_format[0] as typeof outputFormat : current);
    if (!supports('n')) setCount(1);
    else setCount((current) => options?.n?.length && !options.n.includes(String(current)) ? Number(options.n[0]) : current);
  }, [modelId, selectedModel]);

  function applyTemplate(template: Template) {
    setPrompt((current) => current.trim() ? current.trim() + '\n\n' + template.prompt : template.prompt);
  }

  async function generate() {
    if (!generationEnabled || busy || uploading || prompt.trim().length < 3 || !modelId || (requiresQuote&&selectedReservation===undefined)) return;
    setBusy(true); setAction('Generating image'); setError('');
    try {
      const nativeNegativePrompt = supports('negative_prompt');
      const finalPrompt = negativePrompt.trim() && !nativeNegativePrompt
        ? prompt.trim() + '\n\nAvoid these visual elements: ' + negativePrompt.trim()
        : prompt.trim();
      const data = await api<{ assets: GeneratedAsset[]; creditsCharged: number }>('/api/generate/image', 'POST', {
        requestId: crypto.randomUUID(),
        maxCredits:selectedReservation,
        prompt: finalPrompt,
        negativePrompt: nativeNegativePrompt ? negativePrompt.trim() || undefined : undefined,
        model: modelId,
        aspectRatio: aspectRatio || undefined,
        resolution: resolution || undefined,
        quality: quality || undefined,
        outputFormat: supports('output_format') ? outputFormat : undefined,
        count,
        referenceAssetIds: referenceImages.map((item) => item.asset_id).filter((id): id is string => !!id),
      });
      setAssets((current) => [...data.assets, ...current]);
      setReferenceImages([]);
      await refreshMe();
      toast('Generated ' + data.assets.length + ' image' + (data.assets.length === 1 ? '' : 's'), 'ok');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Image generation failed');
    } finally { setBusy(false); setAction(''); }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <header className="rounded-3xl border border-border bg-gradient-to-br from-primary/10 via-card to-card p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary"><ImagePlus className="h-6 w-6" /></div>
            <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[.16em] text-muted-foreground">Create with ilmAI</p><h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Image Studio</h2><p className="mt-1 text-sm text-muted-foreground">Bring your ideas to life.</p></div>
          </div>
          <button type="button" className="btn-outline text-xs" disabled={loadingModels || busy} onClick={loadModels}><RefreshCw className={'h-3.5 w-3.5 '+(loadingModels?'animate-spin':'')} /> Refresh models</button>
        </div>
      </header>

      <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5 rounded-3xl border border-border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2"><WandSparkles className="h-5 w-5 text-primary"/><h3 className="text-lg font-bold">Your idea</h3></div>
          <label className="block space-y-2 text-sm font-semibold">Describe your image
            <textarea className="input min-h-40 resize-y leading-relaxed" disabled={busy} dir="auto" maxLength={6000} placeholder="A world of possibilities… Describe the subject, style, setting, lighting and composition." value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            <span className="block text-right text-[11px] font-normal text-muted-foreground">{prompt.length.toLocaleString()} / 6,000</span>
          </label>
          {supports('imageUrls') && <div className="space-y-2">
            <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">Reference images <span className="font-normal text-muted-foreground">· optional</span></p><span className="text-xs text-muted-foreground">{referenceImages.length}/4</span></div>
            <div className="rounded-2xl border border-dashed border-border bg-muted/20 p-3">
              <AttachmentPicker compact value={referenceImages} onChange={(items) => setReferenceImages(items.slice(0, 4))} disabled={busy} onUploadingChange={setUploading}
                renderTrigger={(open,disabled)=><button type="button" disabled={disabled||referenceImages.length>=4} onClick={open} className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-card"><Plus className="h-5 w-5"/></span><span className="min-w-0"><span className="block text-sm font-semibold">Add reference images</span><span className="block text-xs text-muted-foreground">Choose from your device or drop here</span></span></button>}/>
            </div>
            <p className="text-[11px] text-muted-foreground">Optional images guide the model or provide an image to edit.</p>
          </div>}
          <details className="group rounded-2xl border border-border bg-muted/20 p-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Things to avoid <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">Optional <ChevronDown className="h-4 w-4 transition group-open:rotate-180"/></span></summary>
            <textarea aria-label="Things to avoid" className="input mt-3 min-h-20" disabled={busy} dir="auto" maxLength={1200} placeholder="e.g. blurry details, watermarks, extra fingers…" value={negativePrompt} onChange={(e) => setNegativePrompt(e.target.value)} />
            <span className="mt-2 block text-[11px] text-muted-foreground">Added to your prompt unless the model supports a dedicated negative-prompt setting.</span>
          </details>
          <div className="space-y-3">
            <p className="text-sm font-semibold">Try a creative starting point</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {templates.map((template) => (
                <button key={template.id} type="button" className="flex min-w-0 items-start gap-3 rounded-2xl border border-border bg-background/60 p-3 text-left transition hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" disabled={busy} onClick={() => applyTemplate(template)}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-muted"><ImageIcon className="h-4 w-4 text-muted-foreground"/></span><span className="min-w-0"><span className="block text-sm font-bold">{template.label}</span><span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{template.description}</span></span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="min-w-0 space-y-5 rounded-3xl border border-border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2"><SlidersHorizontal className="h-5 w-5 text-primary"/><h3 className="text-lg font-bold">Image settings</h3></div>
          <ModelPicker models={models} value={modelId} onChange={setModelId} loading={loadingModels} disabled={busy}/>
          {selectedModel && <p className="text-xs leading-relaxed text-muted-foreground">{selectedModel.description || selectedModel.id}</p>}
          {!loadingModels && !models.length && <p role="status" className="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">No image models are currently available to your account.</p>}
          {supports('aspect_ratio') && <RatioPicker options={selectedModel?.parameterOptions?.aspect_ratio?.length ? selectedModel.parameterOptions.aspect_ratio : ASPECT_RATIOS} value={aspectRatio} onChange={setAspectRatio} disabled={busy}/>}
          {supports('resolution') && <div className="space-y-2"><MediaChoice label="Resolution" options={selectedModel?.parameterOptions?.resolution?.length ? selectedModel.parameterOptions.resolution : RESOLUTIONS} value={resolution} onChange={setResolution} disabled={busy} allowDefault/>{!resolution&&selectedModel?.parameterOptions?.resolution?.[0]&&<p className="text-[11px] text-muted-foreground">Auto uses {selectedModel.parameterOptions.resolution[0]}.</p>}</div>}
          {supports('quality') && <MediaChoice label="Quality" options={selectedModel?.parameterOptions?.quality?.length ? selectedModel.parameterOptions.quality : QUALITIES} value={quality} onChange={setQuality} disabled={busy} allowDefault format={v=>v.charAt(0).toUpperCase()+v.slice(1)}/>}
          {supports('output_format') && <MediaChoice label="File format" options={selectedModel?.parameterOptions?.output_format?.length ? selectedModel.parameterOptions.output_format : FORMATS} value={outputFormat} onChange={v=>setOutputFormat(v as typeof outputFormat)} disabled={busy} format={v=>v.toUpperCase()}/>}
          {supports('n') ? <MediaChoice label="Number of images" options={selectedModel?.parameterOptions?.n?.length ? selectedModel.parameterOptions.n : ['1','2','3','4']} value={String(count)} onChange={v=>setCount(Number(v))} disabled={busy}/> : <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5"><span className="text-sm font-semibold">Number of images</span><span className="text-xs text-muted-foreground">1 image / request</span></div>}
          <div className="space-y-3 border-t border-border pt-4">
            {requiresQuote&&<p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">{selectedReservation===undefined?'Price unavailable for these options.':(previewOnly?'Estimated reservation: ':'Reserve up to ')+selectedReservation+' credits; actual provider usage is verified.'}</p>}
            {!generationEnabled&&<p role="status" className="rounded-xl bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">{previewOnly?'Admin catalogue preview: admin accounts (including FREE) cannot submit paid media requests. A non-admin paid-plan account must be used after paid launch or a designated pilot is explicitly enabled.':'Paid media generation is disabled. Model availability alone does not grant paid access.'}</p>}
            {error&&<div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/10 p-3 text-sm text-danger"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0"/><span>{error}</span></div>}
            <button type="button" className="btn-primary w-full !rounded-2xl !py-3.5 text-sm" disabled={!generationEnabled || busy || uploading || loadingModels || !modelId || prompt.trim().length < 3 || (requiresQuote&&selectedReservation===undefined)} onClick={generate}>
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />} {busy ? action || 'Working…' : 'Generate image'}
            </button>
          </div>
        </div>
      </section>
      <GeneratedImageGallery assets={assets} busy={busy}/>
    </div>
  );
}
