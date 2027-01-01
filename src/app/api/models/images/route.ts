import { handle, json } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { mediaLaunch, requireMediaFeature, mediaSubmissionConfig } from '@/lib/media-launch-policy';
import { openRouterImages, configuredMediaIds, allowedMediaModel, isOpenRouterMedia, imageOptions, imageOptionsForUser, safeRange, mediaChargePolicy } from '@/lib/openrouter-media';
import { imageUsd, mediaQuote } from '@/lib/openrouter-media-pricing';
import { getImageModels, supports } from '@/lib/image-models';
import { imagePickerParameters, picsartParamOptions, picsartParamRange } from '@/lib/picsart-models';

export const dynamic = 'force-dynamic';

export const GET = handle(async () => {
  const { profile, isAdmin } = await requireUserApi();
  const feature = await requireMediaFeature('image_generation', profile.id, profile.plan, isAdmin);
  const config = feature.config ?? {};
  if (isOpenRouterMedia(config)) {
    const launch=mediaLaunch(feature,isAdmin,profile.id,profile.plan);
    const policy=await mediaChargePolicy(launch.pilot?mediaSubmissionConfig(feature,isAdmin,profile.id,profile.plan):config);
    const models=(await openRouterImages(profile.id,undefined,launch.preview?undefined:configuredMediaIds(config))).filter(m=>launch.preview||allowedMediaModel(m.id,config));
    return json({models:models.flatMap(m=>{
      const resolutions=imageOptions(m,'resolution');
      const references=safeRange(m,'input_references');
      const quotes:Record<string,number>={};
      for(const res of resolutions.length?resolutions:['default']) for(let refs=0;refs<=Math.min(4,references?.max??0);refs++){
        try{quotes[res+'|'+refs]=mediaQuote(imageUsd(m.pricing,1,refs,res==='default'?undefined:res),policy).reservedCredits}catch{/* not offered */}
      }
      if(!Object.keys(quotes).length)return [];
      return [{id:m.id,name:m.name,description:m.description,provider:m.provider,parameters:imageOptionsForUser(m).filter(k=>k!=='n'),parameterOptions:{aspect_ratio:imageOptions(m,'aspect_ratio'),resolution:resolutions.filter(r=>Object.hasOwn(quotes,r+'|0')),quality:imageOptions(m,'quality'),output_format:imageOptions(m,'output_format'),n:['1']},parameterRanges:{n:{min:1,max:1,step:1}},inputModalities:references&&m.pricing.some(p=>p.billable==='input_image')?['text','image']:['text'],reservationByOptions:quotes}];
    }),defaultModel:config.default_model??null,provider:'openrouter',generationEnabled:launch.enabled,previewOnly:launch.preview,pilot:launch.pilot}, {headers:{'Cache-Control':'private, no-store'}});
  }
  const disabled = Array.isArray(config.disabled_models) ? config.disabled_models.filter((id): id is string => typeof id === 'string') : [];
  const legacyAllowed = Array.isArray(config.allowed_models) ? config.allowed_models.filter((id): id is string => typeof id === 'string') : [];
  const allModels = await getImageModels(profile.id);
  const models = allModels.filter((model) =>
    !disabled.includes(model.id) && (!legacyAllowed.length || legacyAllowed.includes(model.id)),
  );
  const configuredDefault = typeof config.default_model === 'string' ? config.default_model : null;
  if (configuredDefault) models.sort((a, b) => Number(b.id === configuredDefault) - Number(a.id === configuredDefault));
  return json({
    provider:'picsart',generationEnabled:feature.enabled&&feature.visible&&!feature.coming_soon,
    models: models.map((model) => ({
      id: model.id, name: model.name, description: model.description,
      parameters: imagePickerParameters(model),
      parameterOptions: {
        aspect_ratio: picsartParamOptions(model, 'aspectRatio').map(String),
        resolution: picsartParamOptions(model, 'resolution').map(String),
        quality: picsartParamOptions(model, 'quality').map(String),
        output_format: picsartParamOptions(model, 'outputFormat').map(String),
        n: (() => {
          const options = picsartParamOptions(model, 'count').map(String);
          const range = picsartParamRange(model, 'count');
          if (options.length || !range) return options;
          const values: string[] = [];
          for (let value = Math.max(1, Math.ceil(range.min)); value <= Math.min(10, range.max); value += Math.max(1, Math.ceil(range.step))) values.push(String(value));
          return values;
        })(),
      },
      parameterRanges: {
        n: picsartParamRange(model, 'count'),
      },
      inputModalities: supports(model, 'imageUrls') ? ['image'] : ['text'],
      provider: model.provider.name,
    })),
    defaultModel: configuredDefault && models.some((model) => model.id === configuredDefault) ? configuredDefault : null,
  }, { headers: { 'Cache-Control': 'private, max-age=60' } });
});
