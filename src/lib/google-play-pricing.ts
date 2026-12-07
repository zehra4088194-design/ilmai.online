import 'server-only';
import { createHash, createSign } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '@/lib/http';
import { previewBasePlanPrices, toPlayMoney, type BasePlan, type ConvertedPrices } from '@/lib/play-price-preview';

type PlanId = 'pro' | 'elite';
export type CentralPrice = { id: PlanId; price_amount: number; currency: string; period_days: number; active: boolean; updated_at: string };
export type PlayTarget = { packageName: string; productId: string; basePlanId: string };
type Subscription = { packageName: string; productId: string; basePlans: BasePlan[]; taxAndComplianceSettings?: { productTaxCategoryCode?: string } };
type Fetch = typeof fetch;

export const playPricingConfigured = () => Boolean(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON && process.env.GOOGLE_PLAY_PRO_BASE_PLAN_ID && process.env.GOOGLE_PLAY_ELITE_BASE_PLAN_ID);
export const playPricingWriteEnabled = () => process.env.GOOGLE_PLAY_PRICE_SYNC_ENABLED === 'true';
export const playPricingAutoSyncEnabled = () => process.env.GOOGLE_PLAY_AUTO_SYNC_ON_SAVE === 'true' && playPricingWriteEnabled();

export function playTarget(id: PlanId): PlayTarget {
  const productId = id === 'pro' ? (process.env.GOOGLE_PLAY_PRO_PRODUCT_ID || 'ilmai_pro_monthly') : (process.env.GOOGLE_PLAY_ELITE_PRODUCT_ID || 'ilmai_elite_monthly');
  const basePlanId = id === 'pro' ? process.env.GOOGLE_PLAY_PRO_BASE_PLAN_ID : process.env.GOOGLE_PLAY_ELITE_BASE_PLAN_ID;
  const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'online.ilmai.app';
  if (!/^[a-z0-9][a-z0-9_.]{0,39}$/.test(productId) || !basePlanId || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(basePlanId) || !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
    throw new HttpError(503, 'Google Play product/base plan mapping is not configured', 'play_mapping_missing');
  }
  return { packageName, productId, basePlanId };
}

/** Standard OAuth service-account JWT bearer exchange. No client secrets or SDK keys enter the browser. */
export async function getPlayAccessToken(request: Fetch = fetch) {
  const value = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!value) throw new HttpError(503, 'Google Play service account is not configured', 'play_not_configured');
  let credentials: { client_email: string; private_key: string; private_key_id?: string };
  try {
    credentials = z.object({ client_email: z.string().email(), private_key: z.string().min(100), private_key_id: z.string().optional() }).parse(JSON.parse(value));
  } catch { throw new HttpError(503, 'Invalid Google Play service account configuration', 'play_not_configured'); }
  const encode = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const data = encode({ alg: 'RS256', typ: 'JWT', ...(credentials.private_key_id ? { kid: credentials.private_key_id } : {}) }) + '.' + encode({
    iss: credentials.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 300,
  });
  let signature: string;
  try { signature = createSign('RSA-SHA256').update(data).end().sign(credentials.private_key).toString('base64url'); }
  catch { throw new HttpError(503, 'Invalid Google Play signing key', 'play_not_configured'); }
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: data + '.' + signature }),
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const payload = response?.ok ? await response.json().catch(() => null) : null;
  const token = z.object({ access_token: z.string().min(1) }).safeParse(payload);
  if (!token.success) throw new HttpError(502, 'Google Play authorization failed; check service account permissions', 'play_auth_failed');
  return token.data.access_token;
}

export function createPlayPricingClient(token: string, request: Fetch = fetch) {
  const send = async <T>(url: string, method: string, body?: unknown): Promise<T> => {
    const res = await request(url, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: 'no-store', signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (!res?.ok) throw new HttpError(502, 'Google Play pricing request failed' + (res ? ' (HTTP ' + res.status + ')' : ''), 'play_provider_failed');
    return await res.json() as T;
  };
  const app = (target: PlayTarget) => 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/' + encodeURIComponent(target.packageName);
  const url = (target: PlayTarget) => app(target) + '/subscriptions/' + encodeURIComponent(target.productId);
  return {
    get: (target: PlayTarget) => send<Subscription>(url(target), 'GET'),
    convert: (target: PlayTarget, price: ReturnType<typeof toPlayMoney>, taxCode?: string) => send<ConvertedPrices>(app(target) + '/pricing:convertRegionPrices', 'POST', { price, ...(taxCode ? { productTaxCategoryCode: taxCode } : {}) }),
    patch: (target: PlayTarget, version: string, basePlans: BasePlan[]) => {
      const params = new URLSearchParams({ updateMask: 'basePlans', 'regionsVersion.version': version, allowMissing: 'false' });
      // State is output-only. Preserve all other base plan fields, including non-target plans.
      const writable = basePlans.map(({ state: _state, ...plan }) => plan as BasePlan);
      return send<Subscription>(url(target) + '?' + params, 'PATCH', { packageName: target.packageName, productId: target.productId, basePlans: writable });
    },
  };
}

type Client = ReturnType<typeof createPlayPricingClient>;
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, stable(v)]));
  return value;
}

export async function getPricePreview(plan: CentralPrice, target: PlayTarget, client: Client) {
  if (!plan.active || plan.period_days < 28 || plan.period_days > 31) throw new HttpError(409, 'Only active monthly ILMAI plans can be synchronized', 'play_period_mismatch');
  const price = toPlayMoney(Number(plan.price_amount), plan.currency);
  const subscription = await client.get(target);
  if (subscription.packageName !== target.packageName || subscription.productId !== target.productId || !Array.isArray(subscription.basePlans)) throw new HttpError(502, 'Google returned a different subscription');
  const base = subscription.basePlans.find(p => p.basePlanId === target.basePlanId);
  if (!base || base.state !== 'ACTIVE') throw new HttpError(409, 'The configured Google Play monthly base plan must exist and be active');
  const converted = await client.convert(target, price, subscription.taxAndComplianceSettings?.productTaxCategoryCode);
  const preview = previewBasePlanPrices(base, converted);
  const basePlans = subscription.basePlans.map(p => p.basePlanId === target.basePlanId ? preview.basePlan : p);
  const fingerprint = createHash('sha256').update(JSON.stringify(stable({ plan, target, old: subscription.basePlans, next: basePlans, version: preview.regionsVersion }))).digest('hex');
  return { target, sourcePrice: price, regionsVersion: preview.regionsVersion, changes: preview.changes, fingerprint, basePlans };
}

export async function applyPricePreview(plan: CentralPrice, target: PlayTarget, client: Client, fingerprint: string) {
  if (!playPricingWriteEnabled()) throw new HttpError(403, 'Google Play price writes are disabled', 'play_write_disabled');
  const next = await getPricePreview(plan, target, client);
  if (next.fingerprint !== fingerprint) throw new HttpError(409, 'Saved plan or Play prices changed. Preview again before applying.', 'play_preview_stale');
  const result = await client.patch(target, next.regionsVersion, next.basePlans);
  if (result.packageName !== target.packageName || result.productId !== target.productId) throw new HttpError(502, 'Google returned a different subscription after update');
  const actual = result.basePlans?.find(p => p.basePlanId === target.basePlanId);
  const expected = next.basePlans.find(p => p.basePlanId === target.basePlanId);
  if (!actual || !expected) throw new HttpError(502, 'Google did not return the updated base plan. Refresh before retrying.');
  const key = (p: BasePlan) => JSON.stringify(stable(p.regionalConfigs.map(r => [r.regionCode, r.price?.currencyCode ?? '', String(r.price?.units ?? '0'), r.price?.nanos ?? 0, r.newSubscriberAvailability ?? false]).sort((a,b) => String(a[0]).localeCompare(String(b[0])))));
  if (key(actual) !== key(expected)) throw new HttpError(502, 'Google response prices differ from the approved preview. Refresh before retrying.');
  return { updated: true, target, regions: next.changes.length };
}

/** Only changed prices on active, monthly paid tiers may trigger opt-in sync. */
export function shouldAutoSyncPlayPrice(before: {price_amount:unknown;currency:unknown}, after: CentralPrice) {
  return playPricingAutoSyncEnabled() && after.active && ['pro','elite'].includes(after.id) &&
    after.period_days >= 28 && after.period_days <= 31 &&
    (Number(before.price_amount) !== Number(after.price_amount) || before.currency !== after.currency);
}
export async function autoSyncSavedPlayPrice(plan: CentralPrice) {
  const target = playTarget(plan.id);
  const client = createPlayPricingClient(await getPlayAccessToken());
  const preview = await getPricePreview(plan,target,client);
  return applyPricePreview(plan,target,client,preview.fingerprint);
}
