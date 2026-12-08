import type { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { handle, HttpError, json } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { requireFeature } from '@/lib/features';
import { getSettings } from '@/lib/settings';
import { assertStorageConfigured } from '@/lib/storage/b2';
import { ATTACHMENT_UPLOAD_PROTOCOL } from '@/lib/storage/upload-protocol';
import { adminClient } from '@/lib/supabase/admin';
import { attachmentType, OFFICE_LIMITS, sanitizeFilename, uploadLimits, validateDeclaration } from '@/lib/attachment-validation';

export const dynamic = 'force-dynamic';

/** Shared server-enforced limits for all attachment pickers. */
export const GET = handle(async () => {
  const { profile, isAdmin } = await requireUserApi();
  await requireFeature('file_upload', profile.plan, isAdmin);
  return json({ ...uploadLimits((await getSettings()).max_upload_mb), uploadProtocol: ATTACHMENT_UPLOAD_PROTOCOL }, { headers: { 'Cache-Control': 'private, no-store' } });
});

const Body = z.object({ mime: z.string().max(160), size: z.number().int().positive(), name: z.string().max(255).optional() });

/** Reserve a private staging key; the browser sends bytes to the same-origin upload API. */
export const POST = handle(async (req: NextRequest) => {
  const { profile, isAdmin } = await requireUserApi();
  await requireFeature('file_upload', profile.plan, isAdmin);
  const { mime, size, name } = Body.parse(await req.json());
  const limits = uploadLimits((await getSettings()).max_upload_mb);
  const declaredType = attachmentType(mime);
  const maxUploadBytes = declaredType && ['docx', 'pptx', 'xlsx'].includes(declaredType.ext)
    ? Math.min(limits.maxBytes, OFFICE_LIMITS.fileBytes)
    : limits.maxBytes;
  let type;
  try { type = validateDeclaration(mime, size, maxUploadBytes); }
  catch (e) {
    const overTextLimit = declaredType?.kind === 'file' && declaredType.ext !== 'xlsx' && size > limits.maxTextBytes;
    throw new HttpError(size > maxUploadBytes || overTextLimit ? 413 : 400, e instanceof Error ? e.message : 'Invalid file');
  }

  assertStorageConfigured();

  const key = `staging/${profile.id}/${randomUUID()}.${type.ext}`;
  const { data, error } = await adminClient().from('media_assets')
    .insert({ user_id: profile.id, kind: type.kind, storage_key: key, mime, size_bytes: size, status: 'pending', meta: { name: sanitizeFilename(name ?? `attachment.${type.ext}`) } })
    .select('id').single();
  if (error) {
    console.error('[media/upload-url] Could not create media_assets upload record:', {
      code: error.code, message: error.message, details: error.details, hint: error.hint,
    });
    throw new HttpError(503, 'Supabase could not create the upload record. Check the media_assets table and service-role configuration.', 'upload_record_failed');
  }
  return json({ assetId: data.id, uploadProtocol: ATTACHMENT_UPLOAD_PROTOCOL }, { headers: { 'Cache-Control': 'private, no-store' } });
});
