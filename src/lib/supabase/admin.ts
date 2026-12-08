import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { HttpError } from '@/lib/http';

/**
 * Service-role client for the shared Supabase project (ilmai.study + ilmai.online) – bypasses RLS. Server only.
 * Default schema is `online` (this app's own tables). Shared money lives in schema `wallet`; study accounts in `public`:
 *   adminClient().schema('wallet').rpc(...)   ->  use walletDb() below
 *   adminClient().schema('public').from('profiles') -> use studyDb()
 * Always verify the caller (requireAdmin / requireUser) first.
 */
export const adminClient = () => {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    throw new HttpError(503, 'Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)', 'not_configured');
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: 'online' },
  });
};

/** Shared credits wallet (balances, ledger, reservations, usage events, wallet settings). */
export const walletDb = () => adminClient().schema('wallet');
/** ilmai.study's account tables (public.profiles: subscription_tier, role). Read-only from this app. */
export const studyDb = () => adminClient().schema('public');
