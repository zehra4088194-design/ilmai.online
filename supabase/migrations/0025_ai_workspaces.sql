-- 0025 - AI Workspaces: one persistent E2B Linux sandbox per (user, conversation).
-- Writes happen only through server-side code using the service-role client.
begin;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  -- set null (not cascade) so a deleted chat can follow the configured retention window instead of vanishing instantly
  conversation_id uuid references public.conversations(id) on delete set null,
  conversation_deleted_at timestamptz,
  e2b_sandbox_id text,
  status text not null default 'none'
    check (status in ('none','creating','running','paused','resuming','restoring','expired','error','deleted')),
  template text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  paused_at timestamptz,
  expires_at timestamptz,
  last_checkpoint_at timestamptz,
  archive_key text,
  archive_bytes bigint not null default 0 check (archive_bytes >= 0),
  usage jsonb not null default '{}'::jsonb,
  -- compare-and-set token: only the request that wins the transition may create/resume a sandbox
  lock_token uuid,
  lock_until timestamptz,
  unique (user_id, conversation_id)
);
create index if not exists workspaces_user_status on public.workspaces (user_id, status);
create index if not exists workspaces_activity on public.workspaces (status, last_activity_at);

alter table public.workspaces enable row level security;
drop policy if exists "own workspaces read" on public.workspaces;
create policy "own workspaces read" on public.workspaces for select using (auth.uid() = user_id);
-- Deliberately no insert/update/delete policy: clients cannot touch sandbox ids, status or archive keys.
revoke insert, update, delete on public.workspaces from anon, authenticated;

create table if not exists public.workspace_events (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists workspace_events_ws on public.workspace_events (workspace_id, created_at desc);
alter table public.workspace_events enable row level security;
revoke all on public.workspace_events from anon, authenticated;

-- Feature flag (admin controls everything from /admin/features). Off by default.
-- Numeric limits live in config; a missing or zero credits_per_compute_minute means usage is tracked but not charged.
insert into public.feature_flags (key, label, description, icon, enabled, visible, coming_soon, min_plan, sort_order, config) values
  ('ai_workspace', 'AI Workspace', 'Persistent Linux workspace with terminal, files and live preview', 'terminal', false, false, true, 'pro', 100,
   jsonb_build_object(
     'max_active_per_user', 2,
     'idle_timeout_seconds', 900,
     'max_lifetime_seconds', 86400,
     'storage_limit_bytes', 524288000,
     'exec_per_minute', 30,
     'ensure_per_minute', 10,
     'max_tool_iterations', 12,
     'retention_days_after_delete', 7,
     'credits_per_compute_minute', 0,
     'allow_internet', false
   ))
on conflict (key) do nothing;

commit;
