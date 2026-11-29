import type { adminClient } from '@/lib/supabase/admin';
import type { SandboxDriver } from './driver';
import type { WorkspaceConfig } from './config';

export type Db = ReturnType<typeof adminClient>;
export type WorkspaceStatus = 'none' | 'creating' | 'running' | 'paused' | 'resuming' | 'restoring' | 'expired' | 'error' | 'deleted';
export type WorkspaceRow = {
  id: string; user_id: string; conversation_id: string | null; conversation_deleted_at: string | null; e2b_sandbox_id: string | null;
  status: WorkspaceStatus; template: string | null; error: string | null; created_at: string; updated_at: string; last_activity_at: string;
  paused_at: string | null; expires_at: string | null; last_checkpoint_at: string | null; archive_key: string | null; archive_bytes: number;
  usage: { runningSince?: string; computeSeconds?: number; creditsCharged?: number; unpaidComputeSeconds?: number } & Record<string, unknown>;
  lock_token: string | null; lock_until: string | null;
};
export type WorkspaceDeps = { db: Db; driver: SandboxDriver; cfg: WorkspaceConfig; now?: () => Date; archive?: ArchiveStore };
/** Durable archive storage (Backblaze B2 in production). Injected so tests never need credentials. */
export type ArchiveStore = {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string, size: number): Promise<Uint8Array>;
  remove(key: string): Promise<void>;
};
export type PublicWorkspace = {
  id: string; conversationId: string | null; status: WorkspaceStatus; template?: string; createdAt: string; lastActivityAt: string;
  pausedAt: string | null; expiresAt: string | null; lastCheckpointAt: string | null; error: string | null;
  usage: { computeSeconds: number; storageBytes: number; limitStorageBytes: number; creditsUsed: number };
};
