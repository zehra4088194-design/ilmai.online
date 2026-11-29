import 'server-only';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '@/lib/env';
import { HttpError } from '@/lib/http';

let _client: S3Client | null = null;

function resolveB2Region(endpoint: string, configuredRegion: string) {
  let endpointRegion = '';
  try {
    const hostname = new URL(endpoint).hostname;
    endpointRegion = hostname.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i)?.[1] ?? '';
  } catch {
    throw new HttpError(503, 'B2_ENDPOINT must be a valid regional S3 endpoint, for example https://s3.us-west-004.backblazeb2.com.', 'storage_endpoint_invalid');
  }

  const configured = configuredRegion.trim();
  if (!configured || configured.toLowerCase() === 'auto') return endpointRegion || 'us-west-004';
  if (endpointRegion && configured !== endpointRegion) {
    throw new HttpError(
      503,
      `B2_REGION (${configured}) does not match the region in B2_ENDPOINT (${endpointRegion}). Set both to the same bucket region.`,
      'storage_region_mismatch',
    );
  }
  return configured;
}

/** Backblaze B2 through its S3-compatible API. */
function client() {
  if (!env.b2.endpoint || !env.b2.keyId || !env.b2.appKey || !env.b2.bucket)
    throw new HttpError(503, 'Backblaze B2 storage is not configured (B2_* env vars)', 'storage_not_configured');
  return (_client ??= new S3Client({
    endpoint: env.b2.endpoint,
    region: resolveB2Region(env.b2.endpoint, env.b2.region),
    forcePathStyle: true,
    credentials: { accessKeyId: env.b2.keyId, secretAccessKey: env.b2.appKey },
    // B2 rejects the newer default CRC32 checksums – only send them when required
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  }));
}

export const storageConfigured = () => !!(env.b2.endpoint && env.b2.keyId && env.b2.appKey && env.b2.bucket);

export async function putObject(key: string, body: Buffer | Uint8Array, contentType: string) {
  await client().send(new PutObjectCommand({ Bucket: env.b2.bucket, Key: key, Body: body, ContentType: contentType }));
}

export const deleteObject = (key: string) =>
  client().send(new DeleteObjectCommand({ Bucket: env.b2.bucket, Key: key }));

/** Time-limited URL to READ a private object. */
export const signedDownloadUrl = (key: string, expiresIn = 3600) =>
  getSignedUrl(client(), new GetObjectCommand({ Bucket: env.b2.bucket, Key: key }), { expiresIn });

/** Browser credentials can only ever write quarantine keys, never a published object. */
export const signedUploadUrl = (key: string, contentType: string, expiresIn = 300) => {
  if (!key.startsWith('staging/')) throw new Error('Browser uploads must be quarantined');
  return getSignedUrl(client(), new PutObjectCommand({ Bucket: env.b2.bucket, Key: key, ContentType: contentType }), { expiresIn });
};

/** Short-lived upload capability for a server-authorized generated asset; never exposed to browsers. */
export const signedGeneratedUploadUrl = (key: string, contentType: string, expiresIn = 300) => {
  if (!/^generated\/[0-9a-f-]{36}\/(image|video)\/[A-Za-z0-9-]{20,40}\.(png|jpg|webp|avif|mp4|webm)$/.test(key))
    throw new Error('Generated upload keys must use an owned generated media path');
  if (!['image/png','image/jpeg','image/webp','image/avif','video/mp4','video/webm'].includes(contentType))
    throw new Error('Unsupported generated media content type');
  return getSignedUrl(client(), new PutObjectCommand({ Bucket: env.b2.bucket, Key: key, ContentType: contentType }), { expiresIn });
};

export const headObject = (key: string) =>
  client().send(new HeadObjectCommand({ Bucket: env.b2.bucket, Key: key }));

/** Bounded, ETag-pinned private archive read used by per-conversation workspaces. */
export async function getObjectBytes(key: string, maxBytes: number): Promise<Buffer> {
  const head = await headObject(key);
  const size = Number(head.ContentLength ?? -1);
  if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes)
    throw new HttpError(413, 'Stored object exceeds the permitted size', 'storage_object_too_large');
  if (size === 0) return Buffer.alloc(0);
  if (!head.ETag) throw new HttpError(502, 'Storage did not return an object version', 'storage_version_missing');

  const result = await client().send(new GetObjectCommand({
    Bucket: env.b2.bucket, Key: key, IfMatch: head.ETag, VersionId: head.VersionId,
    Range: `bytes=0-${size - 1}`,
  }));
  if (!result.Body) throw new HttpError(502, 'Stored object could not be read', 'storage_object_empty');
  const reader = result.Body.transformToWebStream().getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    if (result.ETag !== head.ETag || result.ContentLength !== size)
      throw new HttpError(502, 'Stored object changed during download', 'storage_object_changed');
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > size || received > maxBytes)
        throw new HttpError(413, 'Stored object exceeds the permitted size', 'storage_object_too_large');
      chunks.push(value);
    }
    if (received !== size) throw new HttpError(502, 'Stored object download was incomplete', 'storage_object_incomplete');
    return Buffer.concat(chunks, received);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Bounded, version/ETag-pinned read. Never fetch a caller-supplied URL or buffer an unbounded SDK body. */
export async function readObject(key: string, expectedSize: number, mime: string, maxBytes: number) {
  const head = await headObject(key);
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 || expectedSize > maxBytes || head.ContentLength !== expectedSize)
    throw new HttpError(400, 'Uploaded file size does not match its declaration');
  if (head.ContentType?.split(';')[0].trim().toLowerCase() !== mime || head.ContentEncoding)
    throw new HttpError(400, 'Uploaded file MIME type does not match its declaration');
  if (!head.ETag) throw new HttpError(400, 'Storage did not return an object version');
  const result = await client().send(new GetObjectCommand({
    Bucket: env.b2.bucket, Key: key, IfMatch: head.ETag, VersionId: head.VersionId,
    Range: `bytes=0-${expectedSize}`, // at most the declared size plus one sentinel byte
  }));
  if (!result.Body) throw new HttpError(400, 'Uploaded file is empty');
  const reader = result.Body.transformToWebStream().getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (result.ETag !== head.ETag || result.ContentLength !== expectedSize ||
        result.ContentType?.split(';')[0].trim().toLowerCase() !== mime || result.ContentEncoding)
      throw new HttpError(400, 'Uploaded file changed during validation');
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expectedSize || size > maxBytes) throw new HttpError(413, 'Uploaded file is too large');
      chunks.push(value);
    }
    if (size !== expectedSize) throw new HttpError(400, 'Uploaded file is incomplete');
    return Buffer.concat(chunks, size);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
