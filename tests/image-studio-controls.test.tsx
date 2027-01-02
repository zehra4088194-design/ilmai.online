import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {filterMediaModels,providerName,ratioPreview,mediaContentUrl,ModelPicker,RatioPicker,MediaChoice,GeneratedImageGallery} from '@/components/tools/MediaStudioControls';

const models=[{id:'qwen/qwen-image-2.1-turbo',name:'Qwen Image',description:'',provider:'OpenRouter / Qwen'},
{id:'bytedance-seed/seedream-4.5',name:'Seedream 4.5',description:'',provider:'ByteDance'},
{id:'recraft/recraft-v4.1-flash',name:'Recraft Flash',description:''}];

describe('Image Studio presentation',()=>{
  it('searches model name, provider and ID without expanding the supplied catalogue',()=>{
    expect(filterMediaModels(models,'QWEN turbo')).toEqual([models[0]]);
    expect(filterMediaModels(models,'bytedance seedream')).toEqual([models[1]]);
    expect(filterMediaModels(models,'unreviewed')).toEqual([]);
    expect(filterMediaModels(models,'  ')).toEqual(models);
    expect(providerName(models[2])).toBe('recraft');
  });
  it('renders a labelled button rather than a native select and honours disabled state',()=>{
    const html=renderToStaticMarkup(<ModelPicker models={models} value={models[1].id} onChange={()=>{}} disabled/>);
    expect(html).not.toContain('<select');
    expect(html).toContain('Seedream 4.5');
    expect(html).toContain('ByteDance');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('disabled=""');
  });
  it('preserves exact aspect options and visually distinguishes landscape and portrait',()=>{
    expect(ratioPreview('16:9').width).toBeGreaterThan(ratioPreview('16:9').height);
    expect(ratioPreview('9:16').height).toBeGreaterThan(ratioPreview('9:16').width);
    expect(ratioPreview('1:1').height).toBe(ratioPreview('1:1').width);
    expect(ratioPreview('invalid')).toEqual({width:24,height:24});
    const html=renderToStaticMarkup(<RatioPicker options={['1:1','9:16']} value="9:16" onChange={()=>{}}/>);
    expect(html).toContain('aria-label="9:16 Portrait" aria-pressed="true"');
    expect(html).not.toContain('16:9');
    expect(html).toContain('Auto');
  });
  it('displays only supplied settings including provider defaults without normalizing values',()=>{
    const html=renderToStaticMarkup(<MediaChoice label="Resolution" options={['2K','4K']} value="" allowDefault onChange={()=>{}}/>);
    expect(html).toContain('2K');
    expect(html).toContain('4K');
    expect(html).not.toContain('1K');
    expect(html).not.toContain('<select');
  });
  it('uses authenticated app-origin gallery links and downloads, not storage URLs',()=>{
    expect(mediaContentUrl('asset/id')).toBe('/api/media/asset%2Fid/content');
    expect(mediaContentUrl('id',true)).toBe('/api/media/id/content?download=1');
    const asset={id:'asset-123',mime:'image/png',sizeBytes:1048576,createdAt:'2027-01-02',url:'https://private-storage.invalid/secret'};
    const html=renderToStaticMarkup(<GeneratedImageGallery assets={[asset]} busy={false}/>);
    expect(html).toContain('src="/api/media/asset-123/content"');
    expect(html).toContain('href="/api/media/asset-123/content?download=1"');
    expect(html).toContain('download=""');
    expect(html).not.toContain('private-storage.invalid');
    expect(html).not.toContain('target="_blank"');
  });
  it('shows empty and pending generation states without pretending an image exists',()=>{
    expect(renderToStaticMarkup(<GeneratedImageGallery assets={[]} busy={false}/>)).toContain('Generate your first image');
    const busy=renderToStaticMarkup(<GeneratedImageGallery assets={[]} busy/>);
    expect(busy).toContain('Creating your image');
    expect(busy).not.toContain('Generate your first image');
  });
});
