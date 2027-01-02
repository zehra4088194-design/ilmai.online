import type { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { adminClient } from '@/lib/supabase/admin';
import { picsartSubmitModel, buildPicsartParams } from '@/lib/picsart-models';
import { getVideoModels } from '@/lib/video-models';
import { signedDownloadUrl } from '@/lib/storage/b2';
import { isOpenRouterMedia } from '@/lib/openrouter-media';
import { mediaLaunch, requireMediaFeature, mediaSubmissionConfig, assertPilotReady } from '@/lib/media-launch-policy';
import { submitOpenRouterVideo } from '@/lib/openrouter-video-job';
import { validateAttachments } from '@/lib/attachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const Body = z.object({
  requestId: z.string().uuid(),
  maxCredits: z.number().int().min(0).max(100000000).optional(),
  prompt: z.string().trim().min(3).max(6000),
  model: z.string().trim().min(1).max(200).optional(),
  duration: z.number().int().min(1).max(120).optional(),
  aspectRatio: z.string().max(24).optional(),
  resolution: z.string().max(16).optional(),
  generateAudio: z.boolean().optional(),
  firstFrameAssetId: z.string().uuid().optional(),
}).strict();

export const GET = handle(async () => {
  const { profile } = await requireUserApi();
  const db = adminClient();
  const { data: rows, error } = await db.from('video_jobs').select('*')
    .eq('user_id',profile.id).order('created_at',{ascending:false}).limit(30);
  if (error) throw error;
  const assetIds = (rows ?? []).map((row)=>row.media_asset_id).filter((value):value is string=>typeof value==='string');
  const { data: assets, error: assetError } = assetIds.length
    ? await db.from('media_assets').select('id,storage_key').in('id',assetIds).eq('user_id',profile.id).eq('kind','video').eq('status','ready')
    : { data:[],error:null };
  if (assetError) throw assetError;
  const urls = new Map<string,string>();
  for (const asset of assets ?? []) urls.set(asset.id,await signedDownloadUrl(asset.storage_key,300));
  return json({
    jobs:(rows ?? []).map((row)=>({
      id:row.id,status:row.status,model:row.model,prompt:row.prompt,config:row.config,
      error:row.error,creditsCharged:row.credits_charged,createdAt:row.created_at,
      completedAt:row.completed_at,
      // Additive web preview identifier; existing native clients retain their signed URL.
      mediaAssetId:row.status==='ready'&&typeof row.media_asset_id==='string'&&urls.has(row.media_asset_id)?row.media_asset_id:null,
      downloadUrl:typeof row.media_asset_id==='string'?urls.get(row.media_asset_id)??null:null,
    })),
  },{headers:{'Cache-Control':'private, no-store'}});
});

export const POST = handle(async (req: NextRequest) => {
  const { profile, isAdmin } = await requireUserApi();
  const feature = await requireMediaFeature('video_generation', profile.id, profile.plan, isAdmin);
  const body = Body.parse(await req.json());
  const config = feature.config ?? {};
  if (isOpenRouterMedia(config)) {
    const submission=mediaSubmissionConfig(feature,isAdmin,profile.id,profile.plan);
    if(mediaLaunch(feature,isAdmin,profile.id,profile.plan).pilot) await assertPilotReady(profile.id);
    return submitOpenRouterVideo(profile.id,isAdmin,submission,body);
  }
  if (!feature.enabled || feature.coming_soon || !feature.visible) throw new HttpError(403,'Legacy media generation is unavailable','media_paid_disabled');
  const creditsPerSecond = Number(config.credits_per_second ?? 0);
  if (!Number.isSafeInteger(creditsPerSecond) || creditsPerSecond <= 0)
    throw new HttpError(503, 'Video credit pricing has not been configured by the administrator', 'video_pricing_unconfigured');

  const allModels = await getVideoModels(false, profile.id);
  const disabled = Array.isArray(config.disabled_models) ? config.disabled_models.filter((id): id is string => typeof id === 'string') : [];
  const legacyAllowed = Array.isArray(config.allowed_models) ? config.allowed_models.filter((id): id is string => typeof id === 'string') : [];
  const candidates = allModels.filter((model) =>
    !disabled.includes(model.id) && (!legacyAllowed.length || legacyAllowed.includes(model.id)),
  );
  const configuredDefault = typeof config.default_model === 'string' ? config.default_model : undefined;
  const requestedModel = body.model ?? configuredDefault ?? 'auto';
  const durationLimit = Math.max(1, Math.min(120, Number(config.max_duration_seconds ?? 30)));
  const referenceFiles = body.firstFrameAssetId
    ? await validateAttachments([body.firstFrameAssetId], profile.id)
    : [];
  if (referenceFiles.some((file) => file.kind !== 'image' || !file.mime?.startsWith('image/')))
    throw new HttpError(400, 'The first-frame reference must be an image');

  const capable = candidates.filter((model) =>
    (body.duration === undefined || model.supportedDurations.includes(body.duration)) &&
    (body.aspectRatio === undefined || !model.supportedAspectRatios.length || model.supportedAspectRatios.includes(body.aspectRatio)) &&
    (body.resolution === undefined || !model.supportedResolutions.length || model.supportedResolutions.includes(body.resolution)) &&
    (!body.generateAudio || model.generateAudio) &&
    (!body.firstFrameAssetId || model.supportedFrameImages.includes('first_frame'))
  );
  const selected = requestedModel === 'auto'
    ? capable.find((model) => model.id === configuredDefault) ?? capable[0]
    : capable.find((model) => model.id === requestedModel);
  if (!selected) {
    if (requestedModel !== 'auto' && !candidates.some((model) => model.id === requestedModel))
      throw new HttpError(400, 'This video model is not enabled by the administrator', 'video_model_disabled');
    throw new HttpError(400, 'No enabled Picsart model supports the requested duration, ratio, resolution, audio or reference image', 'video_capability_mismatch');
  }

  const duration = body.duration ?? selected.supportedDurations[0];
  if (!duration || duration > durationLimit)
    throw new HttpError(400, 'This video duration exceeds the administrator limit', 'video_duration_limit');
  const creditAmount = creditsPerSecond * duration;
  if (!Number.isSafeInteger(creditAmount) || creditAmount <= 0)
    throw new HttpError(400, 'The configured video credit amount is invalid');

  const db = adminClient();
  const maxJobs = Math.max(1, Math.min(10, Number(config.max_concurrent_jobs ?? 2)));
  const { count: activeJobs, error: countError } = await db.from('video_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', profile.id)
    .in('status', ['queued','submitted','processing','downloading','storing']);
  if (countError) throw countError;
  if ((activeJobs ?? 0) >= maxJobs) throw new HttpError(429, 'You already have the maximum number of active video jobs', 'video_job_limit');

  const reservationId = randomUUID();
  const reservation = await db.schema('wallet').rpc('reserve_generation', {
    p_id: reservationId, p_user: profile.id, p_key: body.requestId, p_kind: 'video', p_amount: isAdmin ? 0 : creditAmount,
  });
  if (reservation.error) {
    if (reservation.error.message.includes('insufficient_credits'))
      throw new HttpError(402, 'Not enough credits for this video duration', 'out_of_credits');
    throw reservation.error;
  }
  const reserved = reservation.data as { id: string; status: string; duplicate?: boolean; result?: { jobId?: string } | null };
  if (reserved.duplicate) {
    const { data: existing } = await db.from('video_jobs').select('id,status,model,prompt,config,created_at')
      .eq('user_id', profile.id).eq('generation_request_id', reserved.id).maybeSingle();
    if (!existing) throw new HttpError(409, 'This video request is already being submitted. Retry shortly.');
    return json({ job: existing, duplicate: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  }

  const reservedAmount = isAdmin ? 0 : creditAmount;
  const { error: insertError } = await db.from('video_jobs').insert({
    id: reservationId,
    user_id: profile.id,
    request_key: body.requestId,
    generation_request_id: reservationId,
    provider_job_id: 'pending:' + reservationId,
    model: selected.id,
    prompt: body.prompt,
    config: {
      provider: 'picsart',
      workflow: 'v1/models',
      duration,
      aspect_ratio: body.aspectRatio ?? selected.supportedAspectRatios[0] ?? null,
      resolution: body.resolution ?? selected.supportedResolutions[0] ?? null,
      generate_audio: body.generateAudio ?? false,
      first_frame_asset_id: body.firstFrameAssetId ?? null,
    },
    status: 'queued',
    credits_reserved: reservedAmount,
  }).select('id,status,model,prompt,config,created_at').single();
  if (insertError) {
    await db.schema('wallet').rpc('release_generation', { p_id: reservationId, p_user: profile.id, p_cancelled: false });
    throw insertError;
  }

  try {
    let firstFrameUrl: string | undefined;
    if (body.firstFrameAssetId) {
      const { data: asset, error } = await db.from('media_assets')
        .select('storage_key').eq('id', body.firstFrameAssetId).eq('user_id', profile.id).eq('status', 'ready').maybeSingle();
      if (error) throw error;
      if (!asset) throw new HttpError(404, 'Reference image not found');
      firstFrameUrl = await signedDownloadUrl(asset.storage_key, 300);
    }

    const params = buildPicsartParams(selected, {
      prompt: body.prompt,
      duration,
      aspectRatio: body.aspectRatio,
      resolution: body.resolution,
      generateAudio: body.generateAudio,
      startFrame: firstFrameUrl,
      imageUrls: firstFrameUrl ? [firstFrameUrl] : undefined,
    });
    if (firstFrameUrl && !('startFrame' in params) && !('imageUrls' in params)) {
      throw new HttpError(400, 'This Picsart model does not accept a first-frame or reference image', 'video_reference_unsupported');
    }

    const providerJobId = await picsartSubmitModel(profile.id, selected, params);
    const { data: submitted, error } = await db.from('video_jobs').update({
      provider_job_id: providerJobId,
      status: 'submitted',
      updated_at: new Date().toISOString(),
    }).eq('id', reservationId).eq('user_id', profile.id).select('id,status,model,prompt,config,created_at').single();
    if (error) throw error;
    await db.schema('wallet').from('generation_requests').update({
      result: { videoJobId: reservationId, providerJobId, provider: 'picsart', workflow: 'v1/models' },
    }).eq('id', reservationId).eq('user_id', profile.id).eq('status', 'reserved');
    return json({ job: submitted, duplicate: false }, { status: 202, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    try {
      await db.rpc('fail_video_job', {
        p_job: reservationId,
        p_user: profile.id,
        p_status: 'failed',
        p_error: error instanceof Error ? error.message : 'Video generation submission failed',
      });
    } catch { /* best-effort reservation cleanup */ }
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, error instanceof Error ? error.message : 'Could not submit Picsart video generation', 'video_submit_failed');
  }
});
