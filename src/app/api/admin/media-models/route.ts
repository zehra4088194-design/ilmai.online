import type { NextRequest } from 'next/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { requireAdminApi } from '@/lib/auth';
import { adminClient } from '@/lib/supabase/admin';
import { isOpenRouterMedia, openRouterImages, openRouterVideos, openRouterAdminCatalog, allowedMediaModel, type MediaDiscoveryModel } from '@/lib/openrouter-media';
import { getPicsartModels, type PicsartMode } from '@/lib/picsart-models';
import { readMediaHealth } from '@/lib/media-diagnostics';

export const dynamic = 'force-dynamic';

const ModeSchema = z.enum(['image','video']);
const PatchBody = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('set-enabled'),
    mode: ModeSchema,
    modelId: z.string().min(1).max(200),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal('set-default'),
    mode: ModeSchema,
    modelId: z.string().min(1).max(200),
  }),
]);

const FEATURE_KEY: Record<PicsartMode, string> = {
  image: 'image_generation',
  video: 'video_generation',
};

async function readConfigs() {
  const { data, error } = await adminClient().from('feature_flags')
    .select('key,config').in('key',['image_generation','video_generation']);
  if (error) throw error;
  return new Map((data ?? []).map((item) => [item.key, (item.config ?? {}) as Record<string, unknown>]));
}

export const GET = handle(async (req: NextRequest) => {
  await requireAdminApi();
  const force = req.nextUrl.searchParams.get('refresh') === '1';
  const configs=await readConfigs();
  const imageConfig=configs.get(FEATURE_KEY.image)??{},videoConfig=configs.get(FEATURE_KEY.video)??{};
  // A provider catalogue error (including a rate gate) must never hide the
  // separately authenticated read-only media key diagnostic.
  const [im,vm,oi,ov,health]=await Promise.allSettled([
    isOpenRouterMedia(imageConfig)?Promise.resolve([]):getPicsartModels('image','admin-media-catalog',force),
    isOpenRouterMedia(videoConfig)?Promise.resolve([]):getPicsartModels('video','admin-media-catalog',force),
    isOpenRouterMedia(imageConfig)?openRouterAdminCatalog('admin-media-catalog','image'):Promise.resolve([]),
    isOpenRouterMedia(videoConfig)?openRouterAdminCatalog('admin-media-catalog','video'):Promise.resolve([]),
    isOpenRouterMedia(imageConfig)||isOpenRouterMedia(videoConfig)?readMediaHealth('admin-media-health'):Promise.resolve(null),
  ] as const);
  const value=<T>(result:PromiseSettledResult<T>,fallback:T):T=>result.status==='fulfilled'?result.value:fallback;
  const imageModels=value(im,[]),videoModels=value(vm,[]),orImages=value(oi,[]),orVideos=value(ov,[]),mediaHealth=value(health,null);
  function catalogStatus(result:PromiseSettledResult<unknown>){
    if(result.status==='fulfilled')return 'available';
    return result.reason instanceof HttpError&&result.reason.status===429?'rate-limited':'unavailable';
  }
  const catalogueStatus={image:catalogStatus(isOpenRouterMedia(imageConfig)?oi:im),video:catalogStatus(isOpenRouterMedia(videoConfig)?ov:vm)};
  function shapeOR(models:MediaDiscoveryModel[], config:Record<string,unknown>){
    return models.map(m=>{
      const configuredAllowed=allowedMediaModel(m.id,config);
      return {...m,configuredAllowed,enabled:m.canEnable&&configuredAllowed,isDefault:m.canEnable&&configuredAllowed&&m.id===config.default_model,
        release:m.status==='verified'?'Verified pricing':m.status==='unavailable'?'Verification unavailable':m.status==='different-workflow'?'Unsupported workflow':'Review required'};
    });
  }
  function shape(mode: PicsartMode, models: typeof imageModels) {
    const config = configs.get(FEATURE_KEY[mode]) ?? {};
    const disabled = new Set(Array.isArray(config.disabled_models)
      ? config.disabled_models.filter((id): id is string => typeof id === 'string') : []);
    const legacyAllowed = Array.isArray(config.allowed_models)
      ? config.allowed_models.filter((id): id is string => typeof id === 'string') : [];
    const defaultModel = typeof config.default_model === 'string' ? config.default_model : null;
    return models.map((model) => ({
      id: model.id,
      name: model.name,
      description: model.description,
      provider: model.provider.name,
      release: model.release ?? '',
      features: model.features.map((feature) => feature.label),
      enabled: !disabled.has(model.id) && (!legacyAllowed.length || legacyAllowed.includes(model.id)),
      isDefault: model.id === defaultModel && !disabled.has(model.id) && (!legacyAllowed.length || legacyAllowed.includes(model.id)),
    }));
  }

  return json({
    image: isOpenRouterMedia(imageConfig)?shapeOR(orImages,imageConfig):shape('image', imageModels),
    video: isOpenRouterMedia(videoConfig)?shapeOR(orVideos,videoConfig):shape('video', videoModels),
    providers:{image:isOpenRouterMedia(imageConfig)?'openrouter':'picsart',video:isOpenRouterMedia(videoConfig)?'openrouter':'picsart'},
    mediaHealth,
    catalogueStatus,
    refreshedAt: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
});

export const PATCH = handle(async (req: NextRequest) => {
  await requireAdminApi();
  const body = PatchBody.parse(await req.json());
  const mode = body.mode;
  const key = FEATURE_KEY[mode];
  const { data: row, error: readError } = await adminClient().from('feature_flags')
    .select('config').eq('key',key).single();
  if (readError) throw readError;
  const config = { ...((row?.config ?? {}) as Record<string, unknown>) };
  if(isOpenRouterMedia(config)){
    const enabling=body.action==='set-default'||body.enabled;
    if(enabling){
      const models=mode==='image'?await openRouterImages('admin-media-admin',undefined,[body.modelId]):await openRouterVideos('admin-media-admin',undefined,[body.modelId]);
      if(!models.some(m=>m.id===body.modelId))throw new HttpError(409,'This model is not reviewed for the current OpenRouter request and pricing contract. It cannot be enabled.','media_model_unverified');
    }
    const allowed=new Set(Array.isArray(config.openrouter_allowed_models)?config.openrouter_allowed_models.filter((x):x is string=>typeof x==='string'):[]);
    const disabled=new Set(Array.isArray(config.disabled_models)?config.disabled_models.filter((x):x is string=>typeof x==='string'):[]);
    if(enabling){allowed.add(body.modelId);disabled.delete(body.modelId)}else{allowed.delete(body.modelId);if(config.default_model===body.modelId)config.default_model=null}
    if(body.action==='set-default')config.default_model=body.modelId;
    config.openrouter_allowed_models=[...allowed];config.disabled_models=[...disabled];
    const result=await adminClient().from('feature_flags').update({config,updated_at:new Date().toISOString()}).eq('key',key);
    if(result.error)throw result.error;revalidateTag('flags');
    return json({ok:true,mode,modelId:body.modelId,enabled:allowed.has(body.modelId),isDefault:config.default_model===body.modelId});
  }
  const models = await getPicsartModels(mode,'admin-media-admin');
  if (!models.some((model) => model.id === body.modelId)) {
    throw new HttpError(404, 'That model is not present in the current Picsart catalogue. Refresh the catalogue before enabling it.', 'picsart_model_not_found');
  }
  const disabled = new Set(Array.isArray(config.disabled_models)
    ? config.disabled_models.filter((id): id is string => typeof id === 'string') : []);

  const legacyAllowed = Array.isArray(config.allowed_models)
    ? config.allowed_models.filter((id): id is string => typeof id === 'string') : [];
  if (body.action === 'set-enabled') {
    if (body.enabled) disabled.delete(body.modelId);
    else disabled.add(body.modelId);
    if (legacyAllowed.length) {
      config.allowed_models = body.enabled
        ? [...new Set([...legacyAllowed, body.modelId])]
        : legacyAllowed.filter((id) => id !== body.modelId);
    }
    const enabledCount = models.filter((model) => !disabled.has(model.id)).length;
    if (enabledCount < 1) throw new HttpError(400, 'At least one ' + mode + ' model must remain enabled', 'media_model_required');
    config.disabled_models = [...disabled];
    if (!body.enabled && config.default_model === body.modelId) config.default_model = null;
  } else {
    if (disabled.has(body.modelId)) disabled.delete(body.modelId);
    if (legacyAllowed.length && !legacyAllowed.includes(body.modelId)) config.allowed_models = [...legacyAllowed, body.modelId];
    config.disabled_models = [...disabled];
    config.default_model = body.modelId;
  }

  const { error } = await adminClient().from('feature_flags')
    .update({ config, updated_at: new Date().toISOString() }).eq('key',key);
  if (error) throw error;
  revalidateTag('flags');
  return json({
    ok: true,
    mode,
    modelId: body.modelId,
    enabled: !disabled.has(body.modelId),
    isDefault: config.default_model === body.modelId,
  });
});
