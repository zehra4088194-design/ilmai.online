import {describe,it,expect,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {VIDEO_TEMPLATES,appendVideoPrompt,currentModelQuote,structuredVideoPrompt,EMPTY_PROMPT_DETAILS,EMPTY_BRAND_KIT,sanitizeBrandKit,brandKitPrompt,brandKitStorageKey,reuseVideoDraft,videoPhaseState,type VideoModel} from '@/lib/video-studio-workflow';
import {VideoTemplateLibrary,VideoModelCompare,VideoEstimate} from '@/components/tools/VideoCreativeControls';
import {FreeVideoPromptBuilder,LocalVideoBrandKit} from '@/components/tools/VideoPromptTools';
import {VideoJobCard,type VideoJob} from '@/components/tools/VideoJobCard';
const model:VideoModel={id:'x-ai/grok',name:'Grok Video',provider:'xAI',description:'',supportedAspectRatios:['16:9','9:16'],supportedDurations:[5,8],supportedResolutions:['480p','720p'],supportedFrameImages:[],generateAudio:true,price:null,reservationByOptions:{'5|480p|false':2500,'8|720p|true':6200}};
const options={duration:5,aspectRatio:'16:9',resolution:'480p',generateAudio:false};
const job:VideoJob={id:'owned',model:model.id,prompt:'A quiet forest',status:'ready',config:{duration:5,aspect_ratio:'16:9',resolution:'480p',generate_audio:false},error:null,creditsCharged:2500,createdAt:'today',completedAt:'today',downloadUrl:null};
describe('Video Studio creative workflow',()=>{
 it('provides free editable templates and preserves the user prompt without exceeding the limit',()=>{
   expect(VIDEO_TEMPLATES.map(t=>t.title)).toEqual(expect.arrayContaining(['Product ad','Cinematic scene','Educational explainer','Social short']));
   expect(appendVideoPrompt('My idea','Template text')).toBe('My idea\n\nTemplate text');
   expect(appendVideoPrompt('x'.repeat(6000),'extra')).toBeNull();
   const insert=vi.fn();
   const html=renderToStaticMarkup(<VideoTemplateLibrary templates={[]} onInsert={insert}/>);
   expect(html).toContain('Nothing is generated automatically');expect(html).toContain('Product ad');expect(insert).not.toHaveBeenCalled();
 });
 it('compares only provided model metadata and exact verified option quotes',()=>{
   expect(currentModelQuote(model,options,true,0,30)).toBe(2500);
   expect(currentModelQuote(model,{...options,resolution:'720p'},true,0,30)).toBeUndefined();
   expect(currentModelQuote(model,{...options,aspectRatio:'1:1'},true,0,30)).toBeUndefined();
   expect(currentModelQuote(model,{...options,duration:8},true,0,5)).toBeUndefined();
   expect(currentModelQuote(model,options,false,4,30)).toBe(20);
   const html=renderToStaticMarkup(<VideoModelCompare models={[model]} settings={options} requiresQuote creditsPerSecond={0} maxDuration={30} modelId={model.id} onSelect={()=>{}}/>);
   expect(html).toContain('Grok Video');expect(html).toContain('2,500 credits estimated');expect(html).not.toContain('Best model');
 });
 it('shows a current reservation, not a promised charge or completion time',()=>{
   const html=renderToStaticMarkup(<VideoEstimate reservation={2500} previewOnly={false} duration={5}/>);
   expect(html).toContain('2,500 credits');expect(html).toContain('not a final charge');expect(html).toContain('5 seconds output length');expect(html).toContain('no guaranteed completion time');
   expect(renderToStaticMarkup(<VideoEstimate reservation={undefined} previewOnly duration={5}/>)).toContain('No verified credit quote');
 });
 it('shows only the actual provider phase, not invented completed phases or percentages',()=>{
   expect(videoPhaseState('storing').filter(p=>p.current).map(p=>p.id)).toEqual(['storing']);
   expect(videoPhaseState('failed').some(p=>p.current)).toBe(false);
   const html=renderToStaticMarkup(<VideoJobCard job={{...job,status:'processing'}} active onCheck={()=>{}}/>);
   expect((html.match(/aria-current="step"/g)||[]).length).toBe(1);expect(html).toContain('Creating<span class="sr-only"> (current stage)');expect(html).not.toMatch(/<progress[^>]*value=/);
 });
 it('builds a deterministic, user-controlled prompt preview with labels and no invented details',()=>{
   expect(structuredVideoPrompt('A forest',{...EMPTY_PROMPT_DETAILS,camera:'Slow pan',lighting:'Sunrise'})).toBe('A forest\n\nCamera: Slow pan\nLighting: Sunrise');
   expect(structuredVideoPrompt('A forest',EMPTY_PROMPT_DETAILS)).toBe('A forest');
   expect(structuredVideoPrompt('x'.repeat(6000),{...EMPTY_PROMPT_DETAILS,action:'Walk'})).toBeNull();
   const change=vi.fn();const html=renderToStaticMarkup(<FreeVideoPromptBuilder prompt="A forest" onChange={change}/>);
   expect(html).toContain('uses no AI and costs no credits');expect(html).toContain('Undo last apply');expect(change).not.toHaveBeenCalled();
 });
 it('stores only bounded public-facing brand kit fields, with separate keys per account',()=>{
   const kit=sanitizeBrandKit({name:'My brand',primary:'#2255aa',secondary:'javascript:bad',tone:'Warm',cta:'Learn more',password:'secret',upload:'https://private.invalid'});
   expect(kit).toEqual({name:'My brand',primary:'#2255AA',secondary:'',tone:'Warm',cta:'Learn more'});
   expect(brandKitStorageKey('user-a')).not.toEqual(brandKitStorageKey('user-b'));expect(brandKitStorageKey('')).toBeNull();
   expect(brandKitPrompt(kit)).toContain('Brand name: My brand');expect(brandKitPrompt(kit)).not.toContain('secret');expect(brandKitPrompt(EMPTY_BRAND_KIT)).toBe('');
   const html=renderToStaticMarkup(<LocalVideoBrandKit accountId="user-a" onInsert={()=>{}}/>);
   expect(html).toContain('Local to this browser and this account');expect(html).not.toContain('type="file"');
 });
 it('restores an owned job draft exactly when the current model and price support it',()=>{
   const draft=reuseVideoDraft({...job,config:{...job.config,first_frame_asset_id:'do-not-replay'}},[model],true,0,30);
   expect(draft).toEqual({prompt:job.prompt,modelId:model.id,settings:options,changed:false,referenceNotCopied:true});
   expect(draft).not.toHaveProperty('firstFrameAssetId');
 });
 it('falls back to currently priced supported settings without reusing unavailable models or references',()=>{
   const draft=reuseVideoDraft({...job,model:'removed/model',config:{duration:99,aspect_ratio:'1:1',resolution:'8K',generate_audio:true}},[model],true,0,30);
   expect(draft?.modelId).toBe('auto');expect(draft?.changed).toBe(true);expect(draft?.settings).not.toBeNull();
   expect(currentModelQuote(model,draft!.settings!,true,0,30)).toBeDefined();
   expect(reuseVideoDraft(job,[],true,0,30)?.settings).toBeNull();expect(reuseVideoDraft({...job,prompt:'x'},[model],true,0,30)).toBeNull();
 });
 it('Use again is a draft action separate from generation and does not trigger on render',()=>{
   const reuse=vi.fn();const html=renderToStaticMarkup(<VideoJobCard job={job} active={false} onCheck={()=>{}} onReuse={reuse}/>);
   expect(html).toContain('Use again');expect(html).not.toContain('Generate video');expect(reuse).not.toHaveBeenCalled();
 });
});
