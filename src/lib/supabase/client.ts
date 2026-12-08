import { createBrowserClient } from '@supabase/ssr';

// Default schema `online`: this app's own tables (see ilmai.study database/migrations/018). Auth is shared project-wide.
export const createClient = () =>
  createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { db: { schema: 'online' } });
