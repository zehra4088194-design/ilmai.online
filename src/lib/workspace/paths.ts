import { HttpError } from '@/lib/http';

/** Every workspace file lives under this directory inside the sandbox. */
export const WORKSPACE_ROOT = '/home/user/workspace';
/** Ports the sandbox platform itself uses; never previewable. */
export const RESERVED_PORTS = new Set([49982, 49983]);
export const MAX_PATH_LENGTH = 1024;

/**
 * Normalises a client/AI supplied path to a clean relative path ('' = workspace root).
 * Rejects absolute paths, '..' escapes, NUL bytes and over-long input. This is a first line of defence;
 * file operations additionally resolve symlinks inside the sandbox (see assertInsideRoot in files.ts).
 */
export function cleanRelPath(input: unknown): string {
  if (typeof input !== 'string') throw new HttpError(400, 'A path is required', 'invalid_path');
  const raw = input.replace(/\\/g, '/').trim();
  if (raw.length > MAX_PATH_LENGTH || raw.includes('\0')) throw new HttpError(400, 'Invalid path', 'invalid_path');
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw) || raw.startsWith('~')) throw new HttpError(400, 'Paths must be relative to the workspace', 'invalid_path');
  const parts: string[] = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) throw new HttpError(400, 'Path escapes the workspace', 'path_escape');
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

export const absPath = (rel: string) => (rel ? `${WORKSPACE_ROOT}/${rel}` : WORKSPACE_ROOT);

/** POSIX single-quote escaping for values interpolated into shell commands. */
export const shQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function validPort(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n) || n < 1024 || n > 65535 || RESERVED_PORTS.has(n)) throw new HttpError(400, 'Choose a port between 1024 and 65535', 'invalid_port');
  return n;
}

export function validPid(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n) || n <= 1 || n > 4_194_304) throw new HttpError(400, 'Invalid process id', 'invalid_pid');
  return n;
}

/** Directories skipped in checkpoints because they are reproducible build/dependency output. User source (including dot-files and .git) is always kept. */
export const CHECKPOINT_EXCLUDES = ['node_modules', '.next', '.nuxt', 'dist', 'build', '.cache', '__pycache__', '.venv', 'venv', 'target', '.turbo'];

export const TEXT_FILE_LIMIT_BYTES = 512 * 1024;
export const UPLOAD_LIMIT_BYTES = 25 * 1024 * 1024;
