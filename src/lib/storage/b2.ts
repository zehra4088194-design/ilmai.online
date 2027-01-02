import 'server-only';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '@/lib/env';
import { HttpError } from '@/lib/http';

import { normalizeB2Config, classifyB2Failure } from './b2-config';

let _client: S3Client | null = null;

/** Validate before creating any pending upload records. No key data reaches clients. */
export function assertStorageConfigured() {
  try { return normalizeB2Config(env.b2); }
  catch (error) {
    const failure = classifyB2Failure(error);
    throw new HttpError(failure.status, failure.message, failure.code);
  }
}

function createB2Client(maxAttempts?: number) {
  const config = assertStorageConfigured();
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.keyId, secretAccessKey: config.appKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    ...(maxAttempts === undefined ? {} : { maxAttempts }),
  });
}

function client() { return (_client ??= createB2Client()); }
// Keep archive availability based on presence; invalid config must fail on use,
// not silently disable workspace persistence.
export const storageConfigured = () => !!(env.b2.endpoint.trim() && env.b2.keyId.trim() && env.b2.appKey.trim() && env.b2.bucket.trim());
const bucket = () => assertStorageConfigured().bucket;

async function storageOperation<T>(operation: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (error) {
    if (error instanceof HttpError) throw error;
    const failure = classifyB2Failure(error);
    // Only an allowlisted category and numeric status: no SDK messages or presigned URLs.
    console.error('[b2]', { operation, code: failure.code, status: failure.status });
    throw new HttpError(failure.status, failure.message, failure.code);
  }
}

export async function putObject(key: string, body: Buffer | Uint8Array, contentType: string) {
  await storageOperation('PutObject', () => client().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType })));
}

export const deleteObject = (key: string) =>
  storageOperation('DeleteObject', () => client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key })));

/** Time-limited URL to READ a private object. */
export const signedDownloadUrl = (key: string, expiresIn = 3600) =>
  storageOperation('sign download', () => getSignedUrl(client(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn }));

/** Short-lived upload capability for a server-authorized generated asset; never exposed to browsers. */
export const signedGeneratedUploadUrl = (key: string, contentType: string, expiresIn = 300) => {
  if (!/^generated\/[0-9a-f-]{36}\/(image|video)\/[A-Za-z0-9-]{20,40}\.(png|jpg|webp|avif|mp4|webm)$/.test(key))
    throw new Error('Generated upload keys must use an owned generated media path');
  if (!['image/png','image/jpeg','image/webp','image/avif','video/mp4','video/webm'].includes(contentType))
    throw new Error('Unsupported generated media content type');
  return storageOperation('sign generated upload', () => getSignedUrl(client(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), { expiresIn }));
};

export const headObject = (key: string) =>
  storageOperation('HeadObject', () => client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key })));

/** Bounded, ETag-pinned private archive read used by per-conversation workspaces. */
export async function getObjectBytes(key: string, maxBytes: number): Promise<Buffer> {
  const head = await headObject(key);
  const size = Number(head.ContentLength ?? -1);
  if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes)
    throw new HttpError(413, 'Stored object exceeds the permitted size', 'storage_object_too_large');
  if (size === 0) return Buffer.alloc(0);
  if (!head.ETag) throw new HttpError(502, 'Storage did not return an object version', 'storage_version_missing');

  const result = await storageOperation('GetObject', () => client().send(new GetObjectCommand({
    Bucket: bucket(), Key: key, IfMatch: head.ETag, VersionId: head.VersionId,
    Range: `bytes=0-${size - 1}`,
  })));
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
  } catch (error) {
    return await storageOperation('read body', async () => { throw error; });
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
  const result = await storageOperation('GetObject', () => client().send(new GetObjectCommand({
    Bucket: bucket(), Key: key, IfMatch: head.ETag, VersionId: head.VersionId,
    Range: `bytes=0-${expectedSize - 1}`, // inclusive last byte; never request past EOF
  })));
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
  } catch (error) {
    return await storageOperation('read body', async () => { throw error; });
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Explicit admin-only probe. No user data, DB rows or presigned URLs are created.
 * One attempt per write; remove the exact new version, not unrelated objects.
 */
export async function probeB2Storage(userId: string) {
  const config = assertStorageConfigured();
  const probeClient = createB2Client(1);
  const bytes = Buffer.from('ilmAI private storage diagnostic\n', 'utf8');
  const steps: { prefix: string; operation: string; ok: boolean; code?: string; message?: string }[] = [];
  try {
    for (const prefix of ['staging', 'attachments']) {
      const key = `${prefix}/${userId}/diagnostic-${randomUUID()}.txt`;
      let version: string | undefined;
      let operation = 'PutObject';
      try {
        const written = await storageOperation('probe PutObject', () => probeClient.send(new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: bytes, ContentType: 'text/plain' }), { abortSignal: AbortSignal.timeout(15000) }));
        version = written.VersionId;
        steps.push({ prefix, operation, ok: true });
        operation = 'HeadObject';
        const head = await storageOperation('probe HeadObject', () => probeClient.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key, VersionId: version }), { abortSignal: AbortSignal.timeout(15000) }));
        version ??= head.VersionId;
        if (head.ContentLength !== bytes.length || head.ContentType !== 'text/plain' || !head.ETag) throw new HttpError(502, 'B2 returned unexpected test-object metadata.', 'storage_probe_mismatch');
        steps.push({ prefix, operation, ok: true });
        operation = 'GetObject';
        const result = await storageOperation('probe GetObject', () => probeClient.send(new GetObjectCommand({ Bucket: config.bucket, Key: key, VersionId: version, IfMatch: head.ETag, Range: `bytes=0-${bytes.length - 1}` }), { abortSignal: AbortSignal.timeout(15000) }));
        if (!result.Body) throw new HttpError(502, 'B2 did not return the test object.', 'storage_probe_mismatch');
        const reader = result.Body.transformToWebStream().getReader();
        let received = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (received + value.byteLength > bytes.length || !Buffer.from(value).equals(bytes.subarray(received, received + value.byteLength)))
              throw new HttpError(502, 'B2 returned incorrect test bytes.', 'storage_probe_mismatch');
            received += value.byteLength;
          }
        } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
        if (received !== bytes.length || result.ETag !== head.ETag || result.ContentLength !== bytes.length)
          throw new HttpError(502, 'B2 returned incomplete test bytes.', 'storage_probe_mismatch');
        steps.push({ prefix, operation, ok: true });
      } catch (error) {
        const failure = error instanceof HttpError ? { code: error.code ?? 'storage_probe_failed', message: error.message } : classifyB2Failure(error);
        steps.push({ prefix, operation, ok: false, code: failure.code, message: failure.message });
      } finally {
        // A failed PUT may have committed despite a lost response. Attempt a HEAD
        // for only our random probe key; never delete any pre-existing user object.
        if (!version) {
          try {
            const head = await probeClient.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }), { abortSignal: AbortSignal.timeout(10000) });
            version = head.VersionId;
          } catch { /* cleanup uncertainty is reported below */ }
        }
        if (version) {
          try {
            await storageOperation('probe DeleteObject', () => probeClient.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key, VersionId: version }), { abortSignal: AbortSignal.timeout(15000) }));
            steps.push({ prefix, operation: 'DeleteObject', ok: true });
          } catch (error) {
            const failure = error instanceof HttpError ? { code: error.code ?? 'storage_probe_cleanup_failed', message: error.message } : classifyB2Failure(error);
            steps.push({ prefix, operation: 'DeleteObject', ok: false, code: failure.code, message: failure.message });
          }
        } else {
          steps.push({ prefix, operation: 'DeleteObject', ok: false, code: 'storage_probe_cleanup_unconfirmed', message: 'No test-object version was returned. Cleanup cannot be confirmed; inspect diagnostic-* objects in this prefix if a write may have succeeded.' });
        }
      }
      if (steps.some((step) => !step.ok)) break;
    }
    return { ok: steps.length === 8 && steps.every((step) => step.ok), steps };
  } finally { probeClient.destroy(); }
}

/** Stream an owned, already-validated media object's exact bytes. Never exposes
 * signed URLs or buffers the whole object. Pin version and ETag across HEAD/GET. */
export async function streamPrivateMedia(
  key: string, expectedSize: number, expectedMime: string,
  range: { start: number; end: number } | null, signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const start = range?.start ?? 0, end = range?.end ?? expectedSize - 1;
  const size = end - start + 1;
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 || expectedSize > 150 * 1024 * 1024 ||
      !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || end >= expectedSize)
    throw new HttpError(413, 'Stored media exceeds the permitted bounds', 'media_content_size');
  const head = await storageOperation('media HeadObject', () => client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }), { abortSignal: signal }));
  const type = (v?: string) => v?.split(';')[0].trim().toLowerCase();
  if (head.ContentLength !== expectedSize || type(head.ContentType) !== expectedMime || head.ContentEncoding || !head.ETag)
    throw new HttpError(502, 'Stored media metadata did not match', 'media_content_mismatch');
  const result = await storageOperation('media GetObject', () => client().send(new GetObjectCommand({
    Bucket: bucket(), Key: key, IfMatch: head.ETag, VersionId: head.VersionId,
    ...(range ? { Range: 'bytes=' + start + '-' + end } : {}),
  }), { abortSignal: signal }));
  if (!result.Body) throw new HttpError(502, 'Stored media could not be read', 'media_content_empty');
  const reader = result.Body.transformToWebStream().getReader();
  let released = false, received = 0;
  const release = async () => {
    if (released) return;
    released = true;
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  };
  if (result.ETag !== head.ETag || result.ContentLength !== size || type(result.ContentType) !== expectedMime ||
      result.ContentEncoding || (range ? result.ContentRange !== 'bytes ' + start + '-' + end + '/' + expectedSize : !!result.ContentRange)) {
    await release();
    throw new HttpError(502, 'Stored media changed during download', 'media_content_mismatch');
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) {
          if (received !== size) throw new Error('incomplete media stream');
          controller.close();
          await release();
          return;
        }
        if (value.byteLength > size - received) throw new Error('oversize media stream');
        received += value.byteLength;
        controller.enqueue(value);
      } catch {
        // Never expose a raw SDK error, B2 path or credentials to the browser.
        controller.error(new Error('Could not complete media stream'));
        await release();
      }
    },
    async cancel() { await release(); },
  });
}
