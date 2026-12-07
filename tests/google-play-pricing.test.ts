import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyPricePreview, createPlayPricingClient, getPricePreview, shouldAutoSyncPlayPrice, type CentralPrice, type PlayTarget } from '@/lib/google-play-pricing';

const plan:CentralPrice={id:'pro',price_amount:7,currency:'USD',period_days:30,active:true,updated_at:'2026-12-07'};
const target:PlayTarget={packageName:'online.ilmai.app',productId:'ilmai_pro_monthly',basePlanId:'monthly'};
const current={packageName:target.packageName,productId:target.productId,basePlans:[
  {basePlanId:'monthly',state:'ACTIVE',autoRenewingBasePlanType:{billingPeriodDuration:'P1M'},regionalConfigs:[{regionCode:'US',newSubscriberAvailability:true,price:{currencyCode:'USD',units:'5'}}]},
  {basePlanId:'annual',state:'INACTIVE',autoRenewingBasePlanType:{billingPeriodDuration:'P1Y'},regionalConfigs:[]},
]};
const conversion={convertedRegionPrices:{US:{price:{currencyCode:'USD',units:'7'}}},regionVersion:{version:'2026/01'}};
function mockClient() {
  const request=vi.fn(async (url:RequestInfo|URL,init?:RequestInit)=>{
    if(init?.method==='PATCH'){
      const body=JSON.parse(String(init.body));
      return Response.json(body);
    }
    return Response.json(String(url).includes('convertRegionPrices')?conversion:current);
  });
  return {request,client:createPlayPricingClient('token',request as typeof fetch)};
}
afterEach(()=>vi.unstubAllEnvs());

describe('Google Play price sync',()=>{
  it('reads current provider and converts the saved admin price without writes',async()=>{
    const {request,client}=mockClient();
    const p=await getPricePreview(plan,target,client);
    expect(p.changes[0].proposed.units).toBe('7');
    expect(p.basePlans[1]).toEqual(current.basePlans[1]);
    expect(request.mock.calls.map(c=>c[1]?.method)).toEqual(['GET','POST']);
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({price:{currencyCode:'USD',units:'7',nanos:0}});
  });
  it('requires enabled writes and a fresh preview before applying',async()=>{
    const {request,client}=mockClient();
    const p=await getPricePreview(plan,target,client);
    vi.stubEnv('GOOGLE_PLAY_PRICE_SYNC_ENABLED','false');
    await expect(applyPricePreview(plan,target,client,p.fingerprint)).rejects.toThrow('disabled');
    vi.stubEnv('GOOGLE_PLAY_PRICE_SYNC_ENABLED','true');
    await expect(applyPricePreview({...plan,price_amount:8},target,client,p.fingerprint)).rejects.toThrow('Preview again');
    expect(request.mock.calls.some(c=>c[1]?.method==='PATCH')).toBe(false);
  });
  it('patches only existing base plans, retaining non-target plans and availability',async()=>{
    vi.stubEnv('GOOGLE_PLAY_PRICE_SYNC_ENABLED','true');
    const {request,client}=mockClient();
    const p=await getPricePreview(plan,target,client);
    expect(await applyPricePreview(plan,target,client,p.fingerprint)).toMatchObject({updated:true,regions:1});
    const patch=request.mock.calls.find(c=>c[1]?.method==='PATCH')!;
    expect(String(patch[0])).toContain('allowMissing=false');
    expect(String(patch[0])).toContain('regionsVersion.version=2026%2F01');
    const body=JSON.parse(String(patch[1]?.body));
    expect(body.basePlans[0].state).toBeUndefined();
    expect(body.basePlans[0].regionalConfigs[0]).toMatchObject({newSubscriberAvailability:true,price:{units:'7'}});
    expect(body.basePlans[1].basePlanId).toBe('annual');
  });
});

describe('automatic price sync trigger',()=>{
  it('requires both opt-in flags and a changed price or currency',()=>{
    vi.stubEnv('GOOGLE_PLAY_PRICE_SYNC_ENABLED','false');
    vi.stubEnv('GOOGLE_PLAY_AUTO_SYNC_ON_SAVE','true');
    expect(shouldAutoSyncPlayPrice({...plan,price_amount:5},plan)).toBe(false);
    vi.stubEnv('GOOGLE_PLAY_PRICE_SYNC_ENABLED','true');
    expect(shouldAutoSyncPlayPrice({...plan,price_amount:5},plan)).toBe(true);
    expect(shouldAutoSyncPlayPrice(plan,plan)).toBe(false);
    expect(shouldAutoSyncPlayPrice({...plan,currency:'PKR'},plan)).toBe(true);
    expect(shouldAutoSyncPlayPrice({...plan,price_amount:5},{...plan,active:false})).toBe(false);
    expect(shouldAutoSyncPlayPrice({...plan,price_amount:5},{...plan,period_days:365})).toBe(false);
    vi.stubEnv('GOOGLE_PLAY_AUTO_SYNC_ON_SAVE','false');
    expect(shouldAutoSyncPlayPrice({...plan,price_amount:5},plan)).toBe(false);
  });
});
