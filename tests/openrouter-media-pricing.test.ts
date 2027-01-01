import { describe,it,expect } from 'vitest';
import { imageUsd, videoUsd, mediaQuote, actualMediaCharge, assertRetailCoverage } from '@/lib/openrouter-media-pricing';
const policy = { creditsPerUsd:10000,multiplier:2,maxProviderUsd:4,minimum:1 };
describe('OpenRouter media price coverage',()=>{
  it('uses separate resolution and reference tariffs, not a flat image cost',()=>{
    const lines=[{billable:'output_image',unit:'image',cost_usd:.0184,variant:'1k'},{billable:'output_image',unit:'image',cost_usd:.035,variant:'2k'},{billable:'input_image',unit:'image',cost_usd:.001}];
    expect(imageUsd(lines,2,1,'2K')).toBeCloseTo(.072);
    expect(()=>imageUsd(lines,1,0,'4K')).toThrow();
    expect(()=>imageUsd([...lines,{billable:'output_image',unit:'token',cost_usd:.001}],1,0,'1K')).toThrow();
  });
  it('uses video seconds, resolution and audio price with correct cents conversion',()=>{
    expect(videoUsd('x-ai/grok-imagine-video-1.5-lite',{cents_per_image_input:'1',cents_per_video_output_second_480p:'2'},5,'480p',false,1)).toBeCloseTo(.11);
    expect(videoUsd('google/veo-3.1-lite',{duration_seconds_without_audio_720p:'0.03',duration_seconds_with_audio_720p:'0.05'},4,'720p',true,0)).toBeCloseTo(.20);
    expect(()=>videoUsd('google/veo-3.1-lite',{duration_seconds_without_audio:'0.05'},4,'720p',true,0)).toThrow();
    expect(()=>videoUsd('x-ai/grok-imagine-video-1.5-lite',{cents_per_video_output_second_480p:'2',video_tokens:'0.001'},5,'480p',false,0)).toThrow();
  });
  it('never uses a base image SKU when an unfamiliar premium pricing variant appears',()=>{
    expect(()=>imageUsd([{billable:'output_image',unit:'image',cost_usd:.02},{billable:'output_image',unit:'image',cost_usd:.079,variant:'ultra_high_resolution'}],1,0,'2K')).toThrow();
    expect(imageUsd([{billable:'output_image',unit:'image',cost_usd:.13},{billable:'output_image',unit:'image',cost_usd:.15,variant:'2k'}],1,0,'2K')).toBeCloseTo(.15);
  });
  it('quotes only exact newly reviewed video IDs, fixed output tiers and permitted inputs',()=>{
    expect(videoUsd('runway/gen-4.5',{cents_per_second_output:'12'},5,'720p',false,0)).toBeCloseTo(.6);
    expect(videoUsd('minimax/hailuo-2.3',{duration_seconds:'0.0817'},6,'1080p',false,0)).toBeCloseTo(.4902);
    expect(videoUsd('minimax/hailuo-3-max',{duration_seconds:'0.08',duration_seconds_480p:'0.05',duration_seconds_768p:'0.08'},5,'480p',false,0)).toBeCloseTo(.25);
    expect(videoUsd('minimax/hailuo-3',{duration_seconds:'0.13',reference_images:'0.04'},5,'2K',true,0)).toBeCloseTo(.65);
    expect(videoUsd('tbc/mischief-2',{cents_per_video_output_second_768p:'2'},5,'768p',true,0)).toBeCloseTo(.1);
    for(const [id,skus,res,audio,refs] of [
      ['runway/unknown',{cents_per_second_output:'12'},'720p',false,0],
      ['runway/gen-4.5',{cents_per_second_output:'12'},'720p',true,0],
      ['runway/gen-4.5',{cents_per_second_output:'12',token:'1'},'720p',false,0],
      ['runway/gen-4.5',{cents_per_second_output:'12'},'720p',false,1],
      ['minimax/hailuo-3-max',{duration_seconds:'0.08'},'480p',false,0],
    ] as const)expect(()=>videoUsd(id,skus,5,res,audio,refs)).toThrow();
  });
  it('reserves cost plus headroom; settles verified usage and never silently logs zero or exceeds hold',()=>{
    const q=mediaQuote(.1,policy);
    expect(q.reservedCredits).toBe(2500);
    expect(actualMediaCharge(.1,q)).toEqual({usd:.1,credits:2000});
    for (const bad of [undefined,null,0,'0.1',.126]) expect(()=>actualMediaCharge(bad,q)).toThrow();
    expect(()=>mediaQuote(4,policy)).toThrow();
    expect(()=>mediaQuote(.1,{...policy,multiplier:1})).toThrow();
  });
  it('checks the cheapest shared plan even if an admin reduces plan price',()=>{
    const offers=[{amountUsd:47.9,credits:360000},{amountUsd:33.5,credits:360000}];
    expect(()=>assertRetailCoverage(10000,2,offers)).toThrow();
    expect(()=>assertRetailCoverage(10000,2.5,offers)).not.toThrow();
    expect(()=>assertRetailCoverage(10000,2.5,[...offers,{amountUsd:10,credits:360000}])).toThrow();
  });

});
