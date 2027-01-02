import { HttpError } from '@/lib/http';
import type { FeatureFlag, FeatureKey } from '@/lib/features';
import { getFeatureFlags, requireFeature } from '@/lib/features';
import type { Plan } from '@/lib/auth';
import { openRouterMediaFetch } from '@/lib/openrouter-direct';

const PILOT_TOTAL_USD = .10;
function designatedPilot(userId: string, plan: Plan, isAdmin: boolean) {
  const designated = process.env.ONLINE_MEDIA_PILOT_USER_ID;
  return !isAdmin && (plan === 'pro' || plan === 'elite') && !!designated &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(designated) && userId === designated;
}
/** Preview and authorized paid pilot are independent. Admins always preview;
 * only the exact server-configured paid-plan test account can exercise debit. */
export function mediaLaunch(feature: Pick<FeatureFlag, 'enabled' | 'coming_soon' | 'visible' | 'config'>, isAdmin: boolean, userId='', plan:Plan='free') {
  const config = feature.config ?? {};
  if (config.media_provider !== 'openrouter') return { enabled: false, preview: isAdmin, pilot: false };
  const max = Number(config.openrouter_max_cost_usd);
  const pilotMax = config.openrouter_paid_pilot_max_usd;
  const pilot = designatedPilot(userId,plan,isAdmin) && config.openrouter_paid_pilot_enabled === true &&
    typeof pilotMax === 'number' && Number.isFinite(pilotMax) && pilotMax > 0 && pilotMax <= Math.min(max,PILOT_TOTAL_USD);
  const live = feature.enabled && feature.visible && !feature.coming_soon && config.openrouter_paid_public_enabled === true;
  return { enabled: !isAdmin && (pilot || live), preview: isAdmin, pilot };
}
/** The paid test account may reach only these media APIs while public is off.
 * It cannot use unrelated feature bypasses or be selected by request JSON. */
export async function requireMediaFeature(key: Extract<FeatureKey,'image_generation'|'video_generation'>, userId:string,plan:Plan,isAdmin:boolean) {
  if(designatedPilot(userId,plan,isAdmin)) {
    const f=(await getFeatureFlags()).find(f=>f.key===key);
    if(f&&mediaLaunch(f,isAdmin,userId,plan).pilot)return f;
  }
  return requireFeature(key,plan,isAdmin);
}
export function mediaSubmissionConfig(feature: Pick<FeatureFlag, 'enabled' | 'coming_soon' | 'visible' | 'config'>, isAdmin: boolean, userId='', plan:Plan='free') {
  const state = mediaLaunch(feature,isAdmin,userId,plan);
  if (!state.enabled) throw new HttpError(403,'Paid media generation is not enabled. Catalogue preview makes no paid request.','media_paid_disabled');
  return state.pilot ? {...feature.config,openrouter_max_cost_usd:feature.config.openrouter_paid_pilot_max_usd} : feature.config;
}
/** Do not start a paid trial until the server attests its distinct
 * media key and daily provider + server caps, and never inspect a key value. */
export async function assertPilotReady(userId:string) {
  const response=await openRouterMediaFetch({userId,path:'/providers/media-health',method:'GET',signal:AbortSignal.timeout(10000)}).catch(()=>null);
  const data=response?.ok?await response.json().catch(()=>null):null;
  if(!data||data.ready!==true||typeof data.providerLimitUsd!=='number'||data.providerLimitUsd>PILOT_TOTAL_USD||typeof data.workerLimitUsd!=='number'||data.workerLimitUsd>PILOT_TOTAL_USD)
    throw new HttpError(503,'Paid pilot needs a distinct verified daily media key and server cap of $0.10 or less','media_pilot_budget_unverified');
}
