/** Pure, fail-closed pricing for the initial OpenRouter media launch.
 * Only reviewed fixed-unit SKUs are accepted. Token/megapixel/unknown tariffs
 * must not be guessed. Provider routing is pinned; price quotes expire quickly.
 */
export type ChargePolicy = { creditsPerUsd: number; multiplier: number; maxProviderUsd: number; minimum: number };
export type ImagePriceLine = { billable: string; unit: string; cost_usd: number; variant?: string };
export type MediaQuote = { expectedUsd: number; maxUsd: number; reservedCredits: number; policy: ChargePolicy };
export const IMAGE_PROVIDERS: Readonly<Record<string,string>> = {
  'recraft/recraft-v4.1-flash': 'recraft',
  'qwen/qwen-image-2.1-turbo': 'alibaba',
  'bytedance-seed/seedream-5-0-lite': 'seed',
  'sourceful/riverflow-v2.5-fast': 'sourceful',
  // Explicit provider pairs reviewed against the dedicated Images API on 2027-01-01.
  // These are candidates only; the admin allowlist and paid launch are separate.
  'recraft/recraft-v4.1-flash-v2': 'recraft',
  'recraft/recraft-v4.1': 'recraft',
  'recraft/recraft-v4.1-pro': 'recraft',
  'recraft/recraft-v4': 'recraft',
  'recraft/recraft-v4-pro': 'recraft',
  'recraft/recraft-v3': 'recraft',
  'bytedance-seed/seedream-5-0-flash': 'seed',
  'bytedance-seed/seedream-4.5': 'seed',
  'qwen/qwen-image-2.1-pro': 'alibaba',
  'qwen/qwen-image-3': 'alibaba',
  'qwen/qwen-image-3-pro': 'alibaba',
  'sourceful/riverflow-v2.5-pro': 'sourceful',
  'sourceful/riverflow-v2.6-pro': 'sourceful',
  'sourceful/riverflow-v2.7-pro': 'sourceful',
};
export const VIDEO_PROVIDERS: Readonly<Record<string,string>> = {
  'x-ai/grok-imagine-video-1.5-lite': 'xai',
  'x-ai/grok-imagine-video-1.5': 'xai',
  'x-ai/grok-imagine-video': 'xai',
  'google/veo-3.1-lite': 'google-vertex',
  'google/veo-3.1-fast': 'google-vertex',
  'google/veo-3.1': 'google-vertex',
  // Dedicated Video API text-to-video models with reviewed fixed output tiers.
  'runway/gen-4.5': 'runway',
  'minimax/hailuo-2.3': 'minimax',
  'minimax/hailuo-3-max': 'minimax',
  'minimax/hailuo-3': 'minimax',
  'tbc/mischief-2': 'ambient',
};
const validMoney = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
function requireMoney(n: unknown) {
  if (!validMoney(n)) throw new Error('Provider price or usage is not verified');
  return n;
}
function positiveMoney(n: unknown) {
  const out = requireMoney(n);
  if (!(out > 0)) throw new Error('No verified paid media price');
  return out;
}
export function imageUsd(lines: ImagePriceLine[], count: number, references: number, resolution?: string) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 4 || !Number.isSafeInteger(references) || references < 0 || references > 4 || !lines.length) throw new Error('Unpriced image request');
  // Validate every SKU, even ones not selected. Unknown billing units invalidate
  // the whole endpoint until explicitly implemented, rather than undercharging.
  for (const line of lines) {
    requireMoney(line.cost_usd);
    if (line.unit !== 'image' || !['output_image','input_image'].includes(line.billable)) throw new Error('Unsupported image pricing SKU');
    if (line.billable === 'input_image' && line.variant) throw new Error('Unsupported reference price variant');
    // A generic base price must never hide an unfamiliar premium tier.
    if (line.billable === 'output_image' && line.variant &&
        (typeof line.variant !== 'string' || !/^(1k|1\.5k|2k|4k)$/i.test(line.variant)))
      throw new Error('Unsupported image resolution price variant');
  }
  const output = lines.filter(l => l.billable === 'output_image');
  const selected = output.filter(l => !l.variant || l.variant.toLowerCase() === resolution?.toLowerCase());
  if (!selected.length) throw new Error('Unpriced image resolution');
  // If a provider reports both base and variant lines, use the higher price.
  const unit = positiveMoney(Math.max(...selected.map(l => l.cost_usd)));
  const input = lines.filter(l => l.billable === 'input_image');
  if (references && !input.length) throw new Error('Reference image pricing unavailable');
  return count * (unit + references * Math.max(0, ...input.map(l => l.cost_usd)));
}
export function videoUsd(model: string, skus: Record<string,string>, duration: number, resolution: string, audio: boolean, references: number) {
  if (!Object.hasOwn(VIDEO_PROVIDERS,model) || !Number.isSafeInteger(duration) || duration < 1 || duration > 30 || !Number.isSafeInteger(references) || references < 0 || references > 1) throw new Error('Unpriced video request');
  const r = resolution.toLowerCase();
  const parse = (name: string, divisor = 1) => {
    const raw = skus[name];
    if (typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw)) throw new Error('Provider video price unavailable');
    return requireMoney(Number(raw) / divisor);
  };
  if (model.startsWith('x-ai/')) {
    // These reviewed xAI models use an explicit per-resolution cents/second
    // rate and, separately, one optional start-frame input charge.
    if (Object.keys(skus).some(k => !/^cents_per_video_output_second_(480p|720p|1080p)$/.test(k) && k !== 'cents_per_image_input')) throw new Error('Unexpected xAI pricing SKU');
    return duration * positiveMoney(parse('cents_per_video_output_second_' + r, 100)) +
      (references ? parse('cents_per_image_input',100) * references : 0);
  }
  // Additional mappings are tied to exact IDs, known output resolution and
  // reviewed SKU sets. The current flow never sends input media for these.
  const fixedOutput = (keys:string[],selected:string,divisor=1) => {
    if(references || Object.keys(skus).some(k=>!keys.includes(k)))throw new Error('Unexpected video pricing SKU or reference');
    // Malformed values in any advertised known SKU fail closed.
    for(const key of Object.keys(skus))parse(key,divisor);
    return duration * positiveMoney(parse(selected,divisor));
  };
  if(model==='runway/gen-4.5'){
    if(r!=='720p'||audio)throw new Error('Unsupported Runway option');
    return fixedOutput(['cents_per_second_output'],'cents_per_second_output',100);
  }
  if(model==='minimax/hailuo-2.3'){
    if(r!=='1080p'||audio)throw new Error('Unsupported Hailuo option');
    return fixedOutput(['duration_seconds'],'duration_seconds');
  }
  if(model==='minimax/hailuo-3-max'){
    if(!['480p','768p'].includes(r)||audio)throw new Error('Unsupported Hailuo Max option');
    return fixedOutput(['duration_seconds','duration_seconds_480p','duration_seconds_768p'],'duration_seconds_'+r);
  }
  if(model==='minimax/hailuo-3'){
    if(r!=='2k')throw new Error('Unsupported Hailuo option');
    return fixedOutput(['duration_seconds','reference_images'],'duration_seconds');
  }
  if(model==='tbc/mischief-2'){
    if(r!=='768p')throw new Error('Unsupported Mischief option');
    return fixedOutput(['cents_per_video_output_second_768p'],'cents_per_video_output_second_768p',100);
  }
  // Veo: the current provider catalogue describes audio/resolution SKUs.
  // If a reference is present but has no explicit tariff, keep it unsupported.
  if (references) throw new Error('Veo reference price not verified');
  if (Object.keys(skus).some(k => !/^duration_seconds_(with|without)_audio(?:_(720p|1080p|4k))?$/.test(k))) throw new Error('Unexpected Veo pricing SKU');
  const base = 'duration_seconds_' + (audio ? 'with_audio' : 'without_audio');
  const key = base + '_' + r;
  return duration * positiveMoney(parse(Object.hasOwn(skus,key) ? key : base));
}
/** Check the lowest shared-wallet USD offer. A conservative 50% gross
 * provider-cost ceiling leaves room for payment and storage costs, but cannot
 * turn promotional credits or failed upstream jobs into revenue. */
export function assertRetailCoverage(creditsPerUsd:number,multiplier:number,offers:Array<{amountUsd:number;credits:number}>) {
  if(!offers.length||offers.some(o=>!Number.isFinite(o.amountUsd)||o.amountUsd<=0||!Number.isSafeInteger(o.credits)||o.credits<=0))throw new Error('Shared paid-plan prices are unavailable or invalid');
  const minUsdPerCredit=Math.min(...offers.map(o=>o.amountUsd/o.credits));
  if(!Number.isFinite(creditsPerUsd*multiplier)||1/(creditsPerUsd*multiplier)>minUsdPerCredit*.5)
    throw new Error('Media price too low for the cheapest shared-wallet paid plan');
}
export function mediaQuote(usd: number, policy: ChargePolicy): MediaQuote {
  positiveMoney(usd);
  if (!Number.isSafeInteger(policy.creditsPerUsd) || policy.creditsPerUsd < 1 ||
      !Number.isFinite(policy.multiplier) || policy.multiplier < 1.5 || policy.multiplier > 10 ||
      !Number.isSafeInteger(policy.minimum) || policy.minimum < 0 ||
      !validMoney(policy.maxProviderUsd) || !(policy.maxProviderUsd > 0)) throw new Error('Media credit policy is not approved/configured');
  // A 25% temporary reserve headroom protects the normal case of estimation
  // differences. Actual provider invoice can still exceed this; do not present
  // it as a guaranteed provider price ceiling.
  const maxUsd = Math.ceil(Math.max(1, Math.ceil(usd * 1e6 - 1e-8)) * 1.25) / 1e6;
  if (maxUsd > policy.maxProviderUsd) throw new Error('This media request exceeds the configured spending cap');
  const reservedCredits = Math.max(policy.minimum, Math.ceil(maxUsd * policy.creditsPerUsd * policy.multiplier - 1e-9));
  if (!Number.isSafeInteger(reservedCredits) || reservedCredits < 1) throw new Error('Invalid credit reservation');
  return {expectedUsd: usd,maxUsd,reservedCredits,policy};
}
export function actualMediaCharge(cost: unknown, quote: MediaQuote) {
  const usd = positiveMoney(cost);
  const credits = Math.max(quote.policy.minimum, Math.ceil(usd * quote.policy.creditsPerUsd * quote.policy.multiplier - 1e-9));
  if (!Number.isSafeInteger(credits) || usd > quote.maxUsd || credits > quote.reservedCredits) throw new Error('Provider usage exceeded the reserved quote; reconciliation required');
  return {usd,credits};
}
