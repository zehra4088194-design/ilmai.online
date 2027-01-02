import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ModelPicker,MediaChoice,RatioPicker} from '@/components/tools/MediaStudioControls';
import {VideoJobCard,readyVideoAssetId,videoStage,type VideoJob} from '@/components/tools/VideoJobCard';

const assetId='11111111-1111-4111-8111-111111111111';
const job:VideoJob={id:'job',status:'ready',model:'x-ai/grok',prompt:'Slow camera pan',config:{duration:5,resolution:'480p',aspect_ratio:'16:9'},
  error:null,creditsCharged:2500,createdAt:'2027-01-02',completedAt:'2027-01-02',downloadUrl:'https://private-storage.invalid/video',mediaAssetId:assetId};
describe('Video Studio presentation',()=>{
 it('uses the shared custom model picker with video labels and existing Auto model',()=>{
   const models=[{id:'auto',name:'Auto · compatible model',description:'',provider:'OpenRouter'},{id:'x-ai/grok',name:'Grok Imagine Video',description:'',provider:'xAI'}];
   const html=renderToStaticMarkup(<ModelPicker mediaKind="video" label="Video model" models={models} value="auto" onChange={()=>{}}/>);
   expect(html).toContain('Auto · compatible model');expect(html).toContain('Video model');expect(html).not.toContain('<select');
 });
 it('renders only the exact provider duration, resolution and ratios',()=>{
   const html=renderToStaticMarkup(<div><MediaChoice label="Duration" options={['5','8']} value="5" format={v=>v+' seconds'} onChange={()=>{}}/><MediaChoice label="Resolution" options={['480p','720p']} value="720p" onChange={()=>{}}/><RatioPicker options={['16:9','9:16']} value="16:9" allowDefault={false} onChange={()=>{}}/></div>);
   expect(html).toContain('5 seconds');expect(html).toContain('8 seconds');expect(html).toContain('720p');
   expect(html).toContain('aria-label="16:9 Wide" aria-pressed="true"');expect(html).not.toContain('Auto');expect(html).not.toContain('1080p');expect(html).not.toContain('<select');
 });
 it('uses authenticated private media range endpoint for a ready video and attachment download',()=>{
   const html=renderToStaticMarkup(<VideoJobCard job={job} active={false} onCheck={()=>{}}/>);
   expect(html).toContain('src="/api/media/'+assetId+'/content"');expect(html).toContain('href="/api/media/'+assetId+'/content?download=1"');expect(html).toContain('download=""');expect(html).toContain('Credits charged: 2500');expect(html).not.toContain('private-storage.invalid');expect(html).not.toContain('target="_blank"');
 });
 it('does not create a preview or download for unverified or active files',()=>{
   for(const fixture of [{...job,mediaAssetId:null},{...job,mediaAssetId:'https://unknown.invalid'},{...job,status:'processing'}]){
     expect(readyVideoAssetId(fixture)).toBeNull();
     const html=renderToStaticMarkup(<VideoJobCard job={fixture} active={fixture.status==='processing'} onCheck={()=>{}}/>);
     expect(html).not.toContain('<video');expect(html).not.toContain('Download video');expect(html).not.toContain('private-storage.invalid');
   }
 });
 it('shows genuine stage labels and indeterminate progress, not invented percentages',()=>{
   const active=renderToStaticMarkup(<VideoJobCard job={{...job,status:'downloading'}} active onCheck={()=>{}}/>);
   expect(videoStage('downloading').label).toBe('Preparing file');expect(active).toContain('Video generation in progress');expect(active).toContain('<progress');expect(active).not.toMatch(/<progress[^>]*value=/);
   const failed=renderToStaticMarkup(<VideoJobCard job={{...job,status:'failed',error:'Provider rejected the prompt'}} active={false} onCheck={()=>{}}/>);
   expect(failed).toContain('role="alert"');expect(failed).toContain('Provider rejected the prompt');
 });
});
