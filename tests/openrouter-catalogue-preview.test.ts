import { describe,expect,it,vi } from 'vitest';
const fixture=vi.hoisted(()=>({
  user:vi.fn(),feature:vi.fn(),images:vi.fn(),videos:vi.fn(),generate:vi.fn(),submit:vi.fn(),
}));
vi.mock('@/lib/auth',()=>({requireUserApi:fixture.user}));
vi.mock('@/lib/features',()=>({requireFeature:fixture.feature,getFeatureFlags:vi.fn()}));
vi.mock('@/lib/openrouter-media',async(orig)=>({...await orig<typeof import('@/lib/openrouter-media')>(),openRouterImages:fixture.images,openRouterVideos:fixture.videos,mediaChargePolicy:async()=>({creditsPerUsd:10000,minimum:1,multiplier:2.5,maxProviderUsd:.1})}));
vi.mock('@/lib/openrouter-image-generation',()=>({generateOpenRouterImage:fixture.generate}));
vi.mock('@/lib/openrouter-video-job',()=>({submitOpenRouterVideo:fixture.submit}));
vi.mock('@/lib/ai-router',()=>({aiRouterFetch:vi.fn()}));
vi.mock('@/lib/image-models',()=>({getImageModels:vi.fn()}));
vi.mock('@/lib/video-models',()=>({getVideoModels:vi.fn()}));
vi.mock('@/lib/picsart-models',()=>({imagePickerParameters:vi.fn(),picsartParamOptions:vi.fn(),picsartParamRange:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({walletDb:vi.fn()}));
import { GET as images } from '@/app/api/models/images/route';
import { GET as videos } from '@/app/api/models/videos/route';
const f={key:'image_generation',enabled:false,visible:true,coming_soon:true,config:{media_provider:'openrouter',openrouter_allowed_models:[],openrouter_max_cost_usd:.1,max_duration_seconds:10}};
describe('admin media catalogue preview',()=>{
 it('empty allowlist still displays reviewed image quotes and drops over-cap prices',async()=>{
  fixture.user.mockResolvedValue({profile:{id:'fixture',plan:'pro'},isAdmin:true});fixture.feature.mockResolvedValue(f);
  fixture.images.mockResolvedValue([{id:'cheap',name:'Cheap',provider:'fixture',params:{},pricing:[{billable:'output_image',unit:'image',cost_usd:.007}]},{id:'expensive',name:'Expensive',provider:'fixture',params:{},pricing:[{billable:'output_image',unit:'image',cost_usd:.5}]}]);
  const data=await (await images()).json();
  expect(data).toMatchObject({provider:'openrouter',generationEnabled:false,previewOnly:true,models:[{id:'cheap',reservationByOptions:{'default|0':219}}]});
 });
 it('shows a genuine capped video estimate, never an admin zero quote',async()=>{
  fixture.user.mockResolvedValue({profile:{id:'fixture',plan:'pro'},isAdmin:true});fixture.feature.mockResolvedValue(f);
  fixture.videos.mockResolvedValue([{id:'x-ai/grok-imagine-video-1.5-lite',name:'Grok',provider:'xai',durations:[3,10],ratios:['16:9'],resolutions:['480p'],audio:false,skus:{cents_per_video_output_second_480p:'2'}}]);
  const data=await (await videos()).json();
  expect(data).toMatchObject({provider:'openrouter',generationEnabled:false,previewOnly:true,models:[{reservationByOptions:{'3|480p|false':1875}}]});
  expect(data.models[0].reservationByOptions).not.toHaveProperty('10|480p|false');
 });
});
