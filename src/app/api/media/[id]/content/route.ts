import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { handle, HttpError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth';
import { loadOwnedMedia } from '@/lib/media';
import { sanitizeFilename, attachmentType } from '@/lib/attachment-validation';
import { streamPrivateMedia } from '@/lib/storage/b2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const MAX_BYTES = 150 * 1024 * 1024;
const inlineTypes: Record<string, string> = {
  'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/avif':'avif',
  'video/mp4':'mp4','video/webm':'webm','audio/mpeg':'mp3','audio/mp4':'m4a',
  'audio/wav':'wav','audio/ogg':'ogg','audio/webm':'webm',
};
/** Single RFC byte range, including open-ended and suffix forms. */
function parseMediaRange(raw: string, size: number): {start:number;end:number} | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(raw);
  if (!match || (!match[1] && !match[2])) return null;
  const suffix = !match[1] ? Number(match[2]) : null;
  const start = suffix !== null ? Math.max(0,size-suffix) : Number(match[1]);
  const end = suffix !== null || !match[2] ? size-1 : Math.min(size-1,Number(match[2]));
  if ((suffix !== null && (!Number.isSafeInteger(suffix)||suffix<=0)) || !Number.isSafeInteger(start) ||
      (match[1] && match[2] && !Number.isSafeInteger(Number(match[2]))) ||
      !Number.isSafeInteger(end) || start<0 || start>end || start>=size) return null;
  return {start,end};
}
function disposition(name: string, download: boolean) {
  // ASCII-only fallback + bounded filename; no CR/LF, path components or
  // active type headers. Unicode names can be downloaded with RFC 5987.
  const ascii = name.replace(/[^A-Za-z0-9_. -]/g,'_');
  let encoded = '';
  try { encoded = encodeURIComponent(name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase()); } catch { /* use ASCII fallback */ }
  return (download?'attachment':'inline')+'; filename="'+ascii+'"'+(encoded ? "; filename*=UTF-8''"+encoded : '');
}
const commonHeaders = {
  'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy':'same-origin',
  'Referrer-Policy':'no-referrer',
};
export const GET = handle(async (req: NextRequest, {params}: Ctx) => {
  const { profile } = await requireUserApi();
  const {id} = z.object({id:z.string().uuid()}).parse(await params);
  const asset = await loadOwnedMedia(id,profile.id);
  if (asset.status !== 'ready' || /^(staging|uploads)\//.test(asset.storage_key)) throw new HttpError(404,'File not found');
  // Validate ownership namespace as defence in depth; all production writers
  // use attachments/user, generated/user, or kind/user.
  const parts = asset.storage_key.split('/');
  if (parts[1] !== profile.id || !parts[2] || parts.some(part=>part==='..'||part==='.'||!part)) throw new HttpError(404,'File not found');
  const size = Number(asset.size_bytes);
  const mime = typeof asset.mime === 'string' ? asset.mime.toLowerCase() : '';
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime))
    throw new HttpError(404,'File not found');
  const safeInline = Object.hasOwn(inlineTypes,mime);
  const download = new URL(req.url).searchParams.get('download')==='1'||!safeInline;
  const ext = inlineTypes[mime]??attachmentType(mime)?.ext??'bin';
  const raw = typeof asset.meta?.name==='string'?asset.meta.name:'';
  const preferred = sanitizeFilename(raw || asset.kind+'-'+id.slice(0,8), 'file');
  const filename = preferred.toLowerCase().endsWith('.'+ext) ? preferred : preferred.replace(/\.[A-Za-z0-9]{1,10}$/,'')+'.'+ext;
  const rawRange = req.headers.get('range');
  const range = rawRange ? parseMediaRange(rawRange,size) : null;
  if (rawRange && !range) return new Response(null,{status:416,headers:{...commonHeaders,'Content-Range':'bytes */'+size}});
  const headers:Record<string,string> = {
    ...commonHeaders,
    'Content-Type': safeInline ? mime : 'application/octet-stream',
    'Content-Disposition':disposition(filename,download),
    'Content-Length':String(range ? range.end-range.start+1 : size),
    'Accept-Ranges':'bytes',
  };
  if (range) headers['Content-Range']='bytes '+range.start+'-'+range.end+'/'+size;
  const signal = AbortSignal.any([req.signal,AbortSignal.timeout(240_000)]);
  const body = await streamPrivateMedia(asset.storage_key,size,mime,range,signal);
  return new Response(body,{status:range?206:200,headers});
});
