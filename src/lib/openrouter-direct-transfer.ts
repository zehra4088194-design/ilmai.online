import 'server-only';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from '@/lib/http';
import { deleteObject, signedGeneratedUploadUrl, headObject } from '@/lib/storage/b2';
import { openRouterMediaFetch } from './openrouter-direct';

const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
const TIMEOUT_MS = 240_000;
function videoMime(prefix: Uint8Array): 'video/mp4' | 'video/webm' | null {
  if (prefix.length >= 12 && Buffer.from(prefix.subarray(4, 8)).toString('ascii') === 'ftyp') return 'video/mp4';
  if (prefix.length >= 4 && prefix[0] === 0x1a && prefix[1] === 0x45 && prefix[2] === 0xdf && prefix[3] === 0xa3) return 'video/webm';
  return null;
}

/** Fetch only the completed provider job's authenticated content endpoint. A
 * bounded, private local spool avoids retaining a 150 MB payload in memory.
 * Neither redirects nor provider response bodies are ever forwarded. */
export async function transferOpenRouterVideo(userId: string, sourceUrl: string, maxBytes: number) {
  const match = /^https:\/\/openrouter\.ai\/api(\/v1\/videos\/gen-vid-[A-Za-z0-9_-]{1,180}\/content\?index=0)$/.exec(sourceUrl);
  if (!match || !/^[0-9a-f-]{36}$/.test(userId) || !Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_VIDEO_BYTES)
    throw new HttpError(400, 'Untrusted OpenRouter video content or transfer limit', 'media_source_invalid');
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let dir: string | undefined;
  let key: string | undefined;
  let uploaded = false;
  let stage: 'source'|'spool'|'sign'|'upload'|'head'='source';
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await openRouterMediaFetch({userId, path: match[1], method: 'GET', signal});
    // The authenticated transport must reject all redirects. Never forward
    // the provider key to a CDN or accept a partial range as a whole video.
    if (response.status !== 200 || response.redirected || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new HttpError(502, 'OpenRouter video content is unavailable', 'media_source_failed');
    }
    reader = response.body.getReader();
    // A streaming authenticated content endpoint can omit Content-Length.
    // Measure the complete private spool in that case; a present malformed or
    // contradictory length is still rejected, as is any encoded response.
    const rawLength = response.headers.get('content-length');
    const declaredSize = rawLength===null ? null : Number(rawLength);
    if ((rawLength!==null&&(!/^[1-9][0-9]*$/.test(rawLength)||!Number.isSafeInteger(declaredSize)||Number(declaredSize)<4)) ||
        (response.headers.get('content-encoding') ?? 'identity').toLowerCase() !== 'identity')
      throw new HttpError(502, 'OpenRouter provided an invalid video length or encoding', 'media_source_length_invalid');
    if (declaredSize!==null&&declaredSize>maxBytes) throw new HttpError(413, 'Generated video exceeds the storage limit', 'media_source_too_large');
    stage='spool';
    dir = await mkdtemp(join(tmpdir(), 'ilmai-video-'));
    const filePath = join(dir, 'content');
    const file = await open(filePath, 'wx', 0o600);
    const prefix = Buffer.alloc(Math.min(declaredSize??16, 16));
    let total = 0;
    let mime: 'video/mp4' | 'video/webm' | null = null;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        if (value.byteLength > (declaredSize??maxBytes) - total) throw new HttpError(413, 'Generated video exceeds its declared size', 'media_source_too_large');
        if (total < prefix.length) prefix.set(value.subarray(0, prefix.length - total), total);
        if (total + value.byteLength >= prefix.length && !mime) {
          mime = videoMime(prefix);
          if (!mime) throw new HttpError(502, 'OpenRouter returned an invalid video file signature', 'media_source_signature_invalid');
        }
        for (let offset = 0; offset < value.byteLength;) {
          const result = await file.write(value, offset, value.byteLength - offset, total + offset);
          if (result.bytesWritten <= 0) throw new Error('spool write failed');
          offset += result.bytesWritten;
        }
        total += value.byteLength;
      }
      if(declaredSize!==null&&total!==declaredSize)throw new HttpError(502,'Generated video download was incomplete','media_source_incomplete');
      // A short but valid WebM/MP4 prefix can arrive only at EOF.
      mime ??= videoMime(prefix.subarray(0,Math.min(total,prefix.length)));
      if(total<4||!mime)throw new HttpError(502,'OpenRouter returned an invalid video file signature','media_source_signature_invalid');
      if(signal.aborted)throw new HttpError(502,'Video transfer timed out','media_source_incomplete');
    } finally { await file.close(); }
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    reader = undefined;
    signal.throwIfAborted();
    const size=total;
    key = `generated/${userId}/video/${randomUUID()}.${mime === 'video/mp4' ? 'mp4' : 'webm'}`;
    // Use the existing private B2 signing helper, not arbitrary upstream URLs.
    stage='sign';
    const url = new URL(await signedGeneratedUploadUrl(key, mime, 300));
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.backblazeb2.com') ||
        url.username || url.password || url.port || url.hash || !url.searchParams.has('X-Amz-Signature'))
      throw new HttpError(502, 'Private video storage target is invalid', 'media_storage_invalid');
    stage='upload';
    const body = createReadStream(filePath, { signal });
    try {
      const options = {
        method: 'PUT', redirect: 'error', signal, headers: { 'Content-Type': mime, 'Content-Length': String(size) },
        body, duplex: 'half',
      } as unknown as RequestInit;
      const result = await fetch(url, options);
      await result.body?.cancel().catch(() => undefined);
      if (!result.ok || result.redirected) throw new HttpError(502, 'Private video storage rejected the upload', 'media_storage_failed');
    } finally { body.destroy(); }
    // A lost or incorrect storage response is treated as uncertain; remove only
    // this random object. Never claim settlement or persistence without a match.
    stage='head';
    const head = await headObject(key);
    if (head.ContentLength !== size || head.ContentType !== mime || head.ContentEncoding)
      throw new HttpError(502, 'Private video storage metadata did not match', 'media_storage_mismatch');
    uploaded = true;
    return {storageKey: key, mime, sizeBytes: size};
  } catch (error) {
    if (error instanceof HttpError && [
      'media_source_failed','media_source_length_invalid','media_source_too_large','media_source_signature_invalid',
      'media_source_incomplete','media_storage_invalid','media_storage_failed','media_storage_mismatch',
    ].includes(error.code ?? '')) throw error;
    // No raw HTTP/SDK errors, URLs, filesystem paths or credential data escape.
    throw new HttpError(502,'Could not safely store the generated OpenRouter video',`media_transfer_${stage}_failed`);
  } finally {
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (key && !uploaded) await deleteObject(key).catch(() => undefined);
    if (dir) await rm(dir, {recursive:true, force:true}).catch(() => undefined);
  }
}
