import 'server-only';
import { putObject, deleteObject, getObjectBytes, storageConfigured } from '@/lib/storage/b2';
import { HttpError } from '@/lib/http';
import type { ArchiveStore } from './types';

/** Private B2 bucket only; keys are namespaced by user id + workspace id and never exposed as public URLs. */
export function b2ArchiveStore(maxBytes: number): ArchiveStore | undefined {
  if (!storageConfigured()) return undefined;
  return {
    put: (key, bytes) => putObject(key, bytes, 'application/gzip'),
    remove: async (key) => { await deleteObject(key); },
    async get(key, size) {
      const bytes = await getObjectBytes(key, maxBytes);
      if (size > 0 && bytes.byteLength !== size) throw new HttpError(502, 'The workspace archive size does not match its record', 'archive_corrupt');
      return bytes;
    },
  };
}
