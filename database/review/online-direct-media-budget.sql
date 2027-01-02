-- Review-only production migration: deploy only after explicit owner approval.
-- Direct Next.js transport replaces Worker media admission. Do not run old
-- media-serving and direct-serving replicas concurrently at cutover.
begin;
create table if not exists wallet.media_direct_budget_config (
  singleton boolean primary key default true check(singleton),
  cutover_at timestamptz not null default clock_timestamp()
);
insert into wallet.media_direct_budget_config(singleton) values(true) on conflict do nothing;
alter table wallet.media_direct_budget_config enable row level security;
revoke all on table wallet.media_direct_budget_config from public,anon,authenticated;
grant select on table wallet.media_direct_budget_config to service_role;
create table if not exists wallet.media_direct_attempts (
  id bigint generated always as identity primary key,
  request_id uuid not null,
  user_id uuid not null,
  requested_micros bigint not null check (requested_micros between 1 and 2000000),
  attempted_at timestamptz not null default clock_timestamp()
);
create index if not exists media_direct_attempts_time on wallet.media_direct_attempts(attempted_at);
create index if not exists media_direct_attempts_request on wallet.media_direct_attempts(request_id);
alter table wallet.media_direct_attempts enable row level security;
revoke all on table wallet.media_direct_attempts from public,anon,authenticated;
grant select,insert,delete on table wallet.media_direct_attempts to service_role;
grant usage,select on sequence wallet.media_direct_attempts_id_seq to service_role;
create or replace function wallet.admit_direct_media_attempt(
  p_user uuid,p_request uuid,p_requested_micros bigint,p_limit_micros bigint,p_remaining_micros bigint
) returns boolean language plpgsql security invoker set search_path='' as $$
declare
  v_now timestamptz;
  v_used numeric;
  v_legacy numeric;
  v_kind text;
  v_cutover timestamptz;
begin
  if p_user is null or p_request is null or p_requested_micros is null
      or p_limit_micros is null or p_remaining_micros is null
      or p_requested_micros<=0 or p_limit_micros<=0 or p_limit_micros>2000000
      or p_remaining_micros<0 or p_remaining_micros>p_limit_micros
      or p_requested_micros>p_remaining_micros then return false; end if;
  -- One global transaction lock protects all users and image/video workers.
  perform pg_catalog.pg_advisory_xact_lock(986224031);
  v_now:=clock_timestamp();
  select cutover_at into v_cutover from wallet.media_direct_budget_config where singleton=true;
  if not found then return false; end if;
  select kind into v_kind from wallet.generation_requests
    where id=p_request and user_id=p_user and app='online'
      and kind in ('image','video') and status='reserved' and expires_at>v_now
    for share;
  if not found then return false; end if;
  delete from wallet.media_direct_attempts where attempted_at < v_now-interval '26 hours';
  select coalesce(sum(requested_micros),0) into v_used from wallet.media_direct_attempts;
  -- Conservative transport cutover: account for every prior reservation that
  -- has not been recorded by the direct admission ledger. Unknown quotes
  -- consume the full cap until they age out; no inferred zero cost.
  select coalesce(sum(case when jsonb_typeof(q)='number' then
       case when (q::text)::numeric > 0 and (q::text)::numeric<=2 then
            ceil((q::text)::numeric*1000000) else 2000000 end
       else 2000000 end),0)
    into v_legacy
    from (
      select case when g.kind='image' then g.result->'quote'->'maxUsd'
                  when g.created_at<v_cutover then null::jsonb -- legacy video may have had unseen retries
                  else v.config->'quote'->'maxUsd' end as q
      from wallet.generation_requests g
      left join online.video_jobs v on v.generation_request_id=g.id
      where g.app='online' and g.kind in ('image','video') and g.created_at>=v_now-interval '26 hours'
        and (g.created_at<v_cutover or (g.id<>p_request
          and not exists(select 1 from wallet.media_direct_attempts a where a.request_id=g.id)))
    ) legacy;
  -- Delay/timeout and idempotent retries deliberately retain their attempts.
  if v_used+v_legacy+p_requested_micros>least(p_limit_micros,p_remaining_micros)
    then return false; end if;
  if (select count(*) from wallet.media_direct_attempts
      where user_id=p_user and attempted_at>=v_now-interval '1 minute')>=30 then return false; end if;
  insert into wallet.media_direct_attempts(request_id,user_id,requested_micros,attempted_at)
    values(p_request,p_user,p_requested_micros,v_now);
  return true;
end;
$$;
revoke all on function wallet.admit_direct_media_attempt(uuid,uuid,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function wallet.admit_direct_media_attempt(uuid,uuid,bigint,bigint,bigint) to service_role;
commit;
