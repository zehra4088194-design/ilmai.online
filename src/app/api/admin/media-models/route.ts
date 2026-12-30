import type { NextRequest } from 'next/server';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { requireAdminApi } from '@/lib/auth';
import { adminClient } from '@/lib/supabase/admin';
import { isOpenRouterMedia, openRouterImages, openRouterVideos, allowedMediaModel } from '@/lib/openrouter-media';
import { getPicsartModels, type PicsartMode } from '@/lib/picsart-models';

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
  const [imageModels,videoModels,orImages,orVideos]=await Promise.all([
    isOpenRouterMedia(imageConfig)?Promise.resolve([]):getPicsartModels('image','admin-media-catalog',force),
    isOpenRouterMedia(videoConfig)?Promise.resolve([]):getPicsartModels('video','admin-media-catalog',force),
    isOpenRouterMedia(imageConfig)?openRouterImages('admin-media-catalog'):Promise.resolve([]),
    isOpenRouterMedia(videoConfig)?openRouterVideos('admin-media-catalog'):Promise.resolve([]),
  ]);
  function shapeOR(models:typeof orImages|typeof orVideos, config:Record<string,unknown>){
    return models.map(m=>({id:m.id,name:m.name,description:m.description,provider:'OpenRouter / '+m.provider,release:'Verified pricing',features:[],enabled:allowedMediaModel(m.id,config),isDefault:m.id===config.default_model&&allowedMediaModel(m.id,config)}));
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
    const models=mode==='image'?await openRouterImages('admin-media-admin'):await openRouterVideos('admin-media-admin');
    if(!models.some(m=>m.id===body.modelId))throw new HttpError(404,'This model has no verified OpenRouter price');
    const allowed=new Set(Array.isArray(config.openrouter_allowed_models)?config.openrouter_allowed_models.filter((x):x is string=>typeof x==='string'):[]);
    const disabled=new Set(Array.isArray(config.disabled_models)?config.disabled_models.filter((x):x is string=>typeof x==='string'):[]);
    if(body.action==='set-default'||body.enabled){allowed.add(body.modelId);disabled.delete(body.modelId)}else{allowed.delete(body.modelId);if(config.default_model===body.modelId)config.default_model=null}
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
