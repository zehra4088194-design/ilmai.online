import { afterEach,describe,expect,it,vi } from 'vitest';
vi.mock('@/lib/features',()=>({requireFeature:vi.fn(),getFeatureFlags:vi.fn()}));
vi.mock('@/lib/openrouter-direct',()=>({openRouterMediaFetch:vi.fn()}));
import {mediaLaunch,mediaSubmissionConfig,requireMediaFeature,assertPilotReady} from '@/lib/media-launch-policy';
import {getFeatureFlags,requireFeature} from '@/lib/features';
import {openRouterMediaFetch} from '@/lib/openrouter-direct';
const id='11111111-1111-4111-8111-111111111111';
const f={key:'image_generation',enabled:false,visible:true,coming_soon:true,config:{media_provider:'openrouter',openrouter_max_cost_usd:.1,openrouter_paid_pilot_enabled:true,openrouter_paid_pilot_max_usd:.01}};
afterEach(()=>vi.unstubAllEnvs());
describe('paid media launch boundary',()=>{
 it('admins preview, never submit even if all flags enabled',()=>{
  vi.stubEnv('ONLINE_MEDIA_PILOT_USER_ID',id);
  expect(mediaLaunch(f,true,id,'pro')).toEqual({enabled:false,preview:true,pilot:false});
  expect(()=>mediaSubmissionConfig({...f,enabled:true,coming_soon:false,config:{...f.config,openrouter_paid_public_enabled:true}},true,id,'pro')).toThrow();
 });
 it('exact designated paid-plan account only, with separate explicit pilot cap',()=>{
  vi.stubEnv('ONLINE_MEDIA_PILOT_USER_ID',id);
  expect(mediaLaunch(f,false,id,'pro').pilot).toBe(true);
  expect(mediaSubmissionConfig(f,false,id,'pro').openrouter_max_cost_usd).toBe(.01);
  expect(mediaLaunch(f,false,id,'free').enabled).toBe(false);
  expect(mediaLaunch(f,false,'other','pro').enabled).toBe(false);
  expect(mediaLaunch({...f,config:{...f.config,openrouter_paid_pilot_max_usd:.2}},false,id,'pro').enabled).toBe(false);
  expect(mediaLaunch({...f,config:{...f.config,openrouter_paid_pilot_enabled:'true'}},false,id,'pro').enabled).toBe(false);
 });
 it('never uses feature enable alone as permission for public paid work',()=>{
  expect(mediaLaunch({...f,enabled:true,coming_soon:false},false,id,'pro').enabled).toBe(false);
  expect(mediaLaunch({...f,enabled:true,coming_soon:false,config:{...f.config,openrouter_paid_public_enabled:true}},false,id,'pro').enabled).toBe(true);
 });
 it('only designated account bypasses disabled feature API',async()=>{
  vi.stubEnv('ONLINE_MEDIA_PILOT_USER_ID',id);
  vi.mocked(getFeatureFlags).mockResolvedValue([f as never]);
  await expect(requireMediaFeature('image_generation',id,'pro',false)).resolves.toEqual(f);
  await requireMediaFeature('image_generation','other','pro',false);
  expect(requireFeature).toHaveBeenCalledWith('image_generation','pro',false);
 });
 it('rejects stale or missing key attestation and >10 cent Worker/provider cap',async()=>{
  for(const data of [{ready:false},{ready:true,providerLimitUsd:.1,workerLimitUsd:2},{ready:true,providerLimitUsd:2,workerLimitUsd:.1}]){
   vi.mocked(openRouterMediaFetch).mockResolvedValue(new Response(JSON.stringify(data)));
   await expect(assertPilotReady(id)).rejects.toMatchObject({status:503});
  }
  vi.mocked(openRouterMediaFetch).mockResolvedValue(new Response(JSON.stringify({ready:true,providerLimitUsd:.1,workerLimitUsd:.1})));
  await expect(assertPilotReady(id)).resolves.toBeUndefined();
 });
});
