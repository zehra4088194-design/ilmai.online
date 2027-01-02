import {describe,it,expect,vi} from 'vitest';
vi.mock('@/lib/openrouter-direct',()=>({openRouterMediaFetch:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({walletDb:vi.fn()}));
import {preferredImageParameters,imageOptions,providerPolicy, type OpenRouterImage} from '@/lib/openrouter-media';
import {imageUsd} from '@/lib/openrouter-media-pricing';
describe('Seedream 4.5 reviewed resolution preference',()=>{
  const params={resolution:{type:'enum',values:['1K','2K','4K']},aspect_ratio:{type:'enum',values:['1:1','16:9']},n:{type:'range',min:1,max:10}};
  it('prefers documented 2K in the exact reviewed pair without removing explicit choices or altering price/policy',()=>{
    const id='bytedance-seed/seedream-4.5',provider='seed';
    const model:OpenRouterImage={id,provider,name:'Seedream',description:'',params:preferredImageParameters(id,provider,params),pricing:[{billable:'output_image',unit:'image',cost_usd:.04}]};
    expect(imageOptions(model,'resolution')).toEqual(['2K','1K','4K']);
    expect(imageOptions(model,'aspect_ratio')).toEqual(['1:1','16:9']);
    expect(params.resolution.values).toEqual(['1K','2K','4K']);
    for(const r of imageOptions(model,'resolution'))expect(imageUsd(model.pricing,1,0,r)).toBe(.04);
    expect(providerPolicy(model)).toEqual({only:['seed'],allow_fallbacks:false,data_collection:'deny'});
  });
  it('does not invent unadvertised tiers or change other pairs',()=>{
    const only1={resolution:{type:'enum',values:['1K']}};
    expect(preferredImageParameters('bytedance-seed/seedream-4.5','seed',only1)).toBe(only1);
    expect(preferredImageParameters('bytedance-seed/seedream-4.5','other',params)).toBe(params);
    expect(preferredImageParameters('qwen/qwen-image-2.1-turbo','alibaba',params)).toBe(params);
  });
});
