import 'server-only';
import { HttpError } from '@/lib/http';
import type { FileEntry, SandboxHandle } from './driver';
import { TEXT_FILE_LIMIT_BYTES, UPLOAD_LIMIT_BYTES, WORKSPACE_ROOT, absPath, cleanRelPath, shQuote } from './paths';

const relOf = (abs: string) => abs.slice(WORKSPACE_ROOT.length).replace(/^\//, '');

/**
 * Resolves symlinks INSIDE the sandbox and requires the real target to stay under the workspace root.
 * This stops the file API (and AI file tools) from being pointed outside the project via a symlink.
 * It is an API-level guard; the real security boundary for untrusted code is the E2B sandbox itself.
 */
export async function assertInsideRoot(sb: SandboxHandle, rel: string): Promise<string> {
  const abs = absPath(rel);
  const r = await sb.run(`realpath -m -- ${shQuote(abs)}`, { cwd: '/tmp', timeoutMs: 10_000 });
  const real = r.stdout.trim();
  if (r.exitCode !== 0 || !real) throw new HttpError(400, 'Could not resolve that path', 'invalid_path');
  if (real !== WORKSPACE_ROOT && !real.startsWith(WORKSPACE_ROOT + '/')) throw new HttpError(400, 'Path escapes the workspace', 'path_escape');
  return real;
}

const looksBinary = (b: Uint8Array) => { const n = Math.min(b.length, 4096); for (let i = 0; i < n; i++) if (b[i] === 0) return true; return false; };

export async function listDir(sb: SandboxHandle, relInput: unknown): Promise<(Omit<FileEntry, 'path'> & { path: string })[]> {
  const rel = relInput === '.' || relInput === '' ? '' : cleanRelPath(relInput);
  const real = await assertInsideRoot(sb, rel);
  const entries = await sb.list(real);
  return entries
    .map((e) => ({ ...e, path: relOf(e.path.startsWith('/') ? e.path : `${real}/${e.name}`) }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
}

export async function readText(sb: SandboxHandle, relInput: unknown) {
  const rel = cleanRelPath(relInput);
  if (!rel) throw new HttpError(400, 'A file path is required', 'invalid_path');
  const real = await assertInsideRoot(sb, rel);
  const bytes = await sb.readFile(real);
  const binary = looksBinary(bytes);
  const truncated = bytes.byteLength > TEXT_FILE_LIMIT_BYTES;
  const slice = truncated ? bytes.slice(0, TEXT_FILE_LIMIT_BYTES) : bytes;
  const content = binary ? '' : new TextDecoder().decode(slice);
  // Version = size + cheap hash of content so concurrent edits (user vs AI) are detected on write.
  return { path: rel, content, size: bytes.byteLength, truncated, binary, version: versionOf(bytes) };
}

export function versionOf(bytes: Uint8Array): string {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 16777619); }
  return `${bytes.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

export async function writeText(sb: SandboxHandle, relInput: unknown, content: unknown, expectedVersion?: string) {
  const rel = cleanRelPath(relInput);
  if (!rel) throw new HttpError(400, 'A file path is required', 'invalid_path');
  if (typeof content !== 'string') throw new HttpError(400, 'File content must be text', 'invalid_content');
  const data = new TextEncoder().encode(content);
  if (data.byteLength > UPLOAD_LIMIT_BYTES) throw new HttpError(413, 'File is too large', 'file_too_large');
  const real = await assertInsideRoot(sb, rel);
  if (expectedVersion) {
    const current = await sb.readFile(real).catch(() => null);
    if (current && versionOf(current) !== expectedVersion) throw new HttpError(409, 'The file changed since you opened it. Reload and try again.', 'version_conflict');
  }
  const dir = real.slice(0, real.lastIndexOf('/'));
  const mk = await sb.run(`mkdir -p -- ${shQuote(dir)}`, { cwd: '/tmp', timeoutMs: 10_000 });
  if (mk.exitCode !== 0) throw new HttpError(500, 'Could not create the folder');
  await sb.writeFile(real, content);
  return { ok: true as const, version: versionOf(data) };
}

export async function writeBytes(sb: SandboxHandle, relInput: unknown, bytes: Uint8Array) {
  const rel = cleanRelPath(relInput);
  if (!rel) throw new HttpError(400, 'A file path is required', 'invalid_path');
  if (bytes.byteLength > UPLOAD_LIMIT_BYTES) throw new HttpError(413, 'File is too large', 'file_too_large');
  const real = await assertInsideRoot(sb, rel);
  await sb.run(`mkdir -p -- ${shQuote(real.slice(0, real.lastIndexOf('/')))}`, { cwd: '/tmp', timeoutMs: 10_000 });
  await sb.writeFile(real, bytes);
}

export async function readBytes(sb: SandboxHandle, relInput: unknown): Promise<Uint8Array> {
  const rel = cleanRelPath(relInput);
  if (!rel) throw new HttpError(400, 'A file path is required', 'invalid_path');
  const bytes = await sb.readFile(await assertInsideRoot(sb, rel));
  if (bytes.byteLength > UPLOAD_LIMIT_BYTES) throw new HttpError(413, 'File is too large to download here', 'file_too_large');
  return bytes;
}

async function shell(sb: SandboxHandle, cmd: string, fail: string) {
  const r = await sb.run(cmd, { cwd: '/tmp', timeoutMs: 30_000 });
  if (r.exitCode !== 0) throw new HttpError(400, `${fail}: ${(r.stderr || r.stdout).trim().slice(-200)}`, 'file_operation_failed');
  return r;
}

export async function makeDir(sb: SandboxHandle, relInput: unknown) {
  const rel = cleanRelPath(relInput);
  if (!rel) throw new HttpError(400, 'A folder name is required', 'invalid_path');
  await shell(sb, `mkdir -p -- ${shQuote(await assertInsideRoot(sb, rel))}`, 'Could not create the folder');
}

export async function removePath(sb: SandboxHandle, relInput: unknown) {
  const rel = cleanRelPath(relInput);
  if (!rel) throw new HttpError(400, 'Refusing to delete the workspace root', 'invalid_path');
  // Resolve and validate first; operate only on the checked real path.
  const real = await assertInsideRoot(sb, rel);
  await shell(sb, `rm -rf -- ${shQuote(real)}`, 'Could not delete');
}

export async function movePath(sb: SandboxHandle, fromInput: unknown, toInput: unknown) {
  const from = cleanRelPath(fromInput); const to = cleanRelPath(toInput);
  if (!from || !to) throw new HttpError(400, 'Source and destination are required', 'invalid_path');
  const a = await assertInsideRoot(sb, from); const b = await assertInsideRoot(sb, to);
  await shell(sb, `mkdir -p -- ${shQuote(b.slice(0, b.lastIndexOf('/')))} && mv -T -- ${shQuote(a)} ${shQuote(b)}`, 'Could not move');
}

export async function searchText(sb: SandboxHandle, query: unknown, limit = 100) {
  if (typeof query !== 'string' || !query.trim() || query.length > 200) throw new HttpError(400, 'Enter a search term (max 200 characters)', 'invalid_query');
  const r = await sb.run(
    `grep -rIn --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.next -F -m 5 -- ${shQuote(query)} . | head -n ${limit}`,
    { cwd: WORKSPACE_ROOT, timeoutMs: 20_000 });
  return r.stdout.split('\n').filter(Boolean).map((line) => {
    const m = /^\.\/(.+?):(\d+):(.*)$/.exec(line);
    return m ? { path: m[1], line: Number(m[2]), text: m[3].slice(0, 240) } : null;
  }).filter((x): x is { path: string; line: number; text: string } => !!x);
}
