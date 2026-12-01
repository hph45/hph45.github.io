begin;

-- Tokens never appear in profile responses or public aggregates. A registration
-- belongs to one authenticated session; signing out invalidates its deliveries.
create table public.matchmaking_push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  device_token text not null check (device_token ~ '^[0-9a-f]+$' and length(device_token) between 32 and 512 and length(device_token) % 2 = 0),
  environment text not null check (environment in ('sandbox', 'production')),
  enabled boolean not null default true,
  revision uuid not null default gen_random_uuid(),
  notifications_since timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (environment, device_token)
);
create index matchmaking_push_devices_owner on public.matchmaking_push_devices(user_id) where enabled;

-- No historical backfill: only releases made after this migration create events.
create table public.matchmaking_push_events (
  match_id uuid not null references public.matchmaking_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  released_at timestamptz not null,
  primary key (match_id, user_id)
);
create index matchmaking_push_events_due on public.matchmaking_push_events(user_id, released_at);

-- A round normally releases several matches at the same timestamp. One delivery
-- per device/release groups them into one alert, including across worker retries.
create table public.matchmaking_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.matchmaking_push_devices(id) on delete cascade,
  device_revision uuid not null,
  released_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  last_error text,
  sent_at timestamptz,
  unique (device_id, device_revision, released_at)
);
create index matchmaking_push_delivery_queue on public.matchmaking_push_deliveries(available_at)
  where status in ('pending', 'sending');

alter table public.matchmaking_push_devices enable row level security;
alter table public.matchmaking_push_events enable row level security;
alter table public.matchmaking_push_deliveries enable row level security;
revoke all on public.matchmaking_push_devices, public.matchmaking_push_events, public.matchmaking_push_deliveries
  from public, anon, authenticated;
grant all on public.matchmaking_push_devices, public.matchmaking_push_events, public.matchmaking_push_deliveries to service_role;

create function public.matchmaking_push_session_active(p_session uuid, p_user uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = p_user
    and (s.not_after is null or s.not_after > now()));
end;
$$;
revoke all on function public.matchmaking_push_session_active(uuid,uuid) from public, anon, authenticated;

create function public.register_matchmaking_push_device(
  p_device_token text, p_environment text, p_expected_user_id uuid, p_enabled boolean default null
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_session uuid := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'session_id', '')::uuid;
  v_enabled boolean;
begin
  if v_user is null or v_user is distinct from p_expected_user_id or v_session is null
    or not public.matchmaking_push_session_active(v_session, v_user) then
    raise exception using errcode = '42501', message = 'SIGN_IN_REQUIRED';
  end if;
  if p_device_token is null or p_device_token !~ '^[0-9a-fA-F]+$' or length(p_device_token) not between 32 and 512
    or length(p_device_token) % 2 <> 0 or p_environment is null or p_environment not in ('sandbox', 'production') then
    raise exception using errcode = '22023', message = 'INVALID_PUSH_DEVICE';
  end if;
  insert into public.matchmaking_push_devices as d(user_id, session_id, device_token, environment, enabled)
    values(v_user, v_session, lower(p_device_token), p_environment, coalesce(p_enabled, true))
  on conflict (environment, device_token) do update set
    user_id = excluded.user_id, session_id = excluded.session_id,
    enabled = coalesce(p_enabled, case when d.user_id = excluded.user_id then d.enabled else true end),
    revision = case when d.user_id <> excluded.user_id or d.session_id <> excluded.session_id
      or (not d.enabled and p_enabled is true) then gen_random_uuid() else d.revision end,
    notifications_since = case when d.user_id <> excluded.user_id or d.session_id <> excluded.session_id
      or (not d.enabled and p_enabled is true) then now() else d.notifications_since end,
    updated_at = now()
  returning enabled into v_enabled;
  return v_enabled;
end;
$$;

create function public.unregister_matchmaking_push_device(p_device_token text, p_environment text, p_expected_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or auth.uid() is distinct from p_expected_user_id then
    raise exception using errcode = '42501', message = 'SIGN_IN_REQUIRED';
  end if;
  delete from public.matchmaking_push_devices
    where device_token = lower(p_device_token) and environment = p_environment and user_id = auth.uid();
end;
$$;
revoke all on function public.register_matchmaking_push_device(text,text,uuid,boolean),
  public.unregister_matchmaking_push_device(text,text,uuid) from public, anon;
grant execute on function public.register_matchmaking_push_device(text,text,uuid,boolean),
  public.unregister_matchmaking_push_device(text,text,uuid) to authenticated;

create function public.queue_matchmaking_push_release()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.released_at is null then
    delete from public.matchmaking_push_events where match_id = new.id;
  elsif tg_op = 'INSERT' or new.released_at is distinct from old.released_at then
    insert into public.matchmaking_push_events(match_id, user_id, released_at)
      select new.id, mm.user_id, new.released_at from public.matchmaking_match_members mm where mm.match_id = new.id
    on conflict (match_id, user_id) do update set released_at = excluded.released_at;
  end if;
  return new;
end;
$$;
revoke all on function public.queue_matchmaking_push_release() from public, anon, authenticated;
create trigger queue_matchmaking_push_release after insert or update of released_at on public.matchmaking_matches
  for each row execute function public.queue_matchmaking_push_release();

-- Re-evaluate visibility at send time. A removed, rescheduled, blocked or already
-- opened introduction must not generate a stale notification.
create function public.matchmaking_push_match_count(p_user uuid, p_released_at timestamptz)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.matchmaking_push_events e
  join public.matchmaking_matches m on m.id = e.match_id and m.released_at = e.released_at
  join public.matchmaking_match_members mine on mine.match_id = m.id and mine.user_id = e.user_id
  where e.user_id = p_user and e.released_at = p_released_at and m.released_at <= now()
    and mine.revealed_at is null
    and (select count(*) from public.matchmaking_match_members mm where mm.match_id = m.id) = 2
    and exists (select 1 from public.matchmaking_profiles p where p.user_id = e.user_id and p.is_active)
    and not exists (select 1 from public.matchmaking_match_members other where other.match_id = m.id
      and other.user_id <> e.user_id and public.matchmaking_pair_blocked(e.user_id, other.user_id));
$$;
revoke all on function public.matchmaking_push_match_count(uuid,timestamptz) from public, anon, authenticated;

create function public.claim_matchmaking_push_deliveries(p_limit integer default 50)
returns table(delivery_id uuid, lease_id uuid) language plpgsql security definer set search_path = '' as $$
begin
  delete from public.matchmaking_push_deliveries where released_at < now() - interval '30 days';
  delete from public.matchmaking_push_events where released_at < now() - interval '30 days';

  insert into public.matchmaking_push_deliveries(device_id, device_revision, released_at)
  select distinct d.id, d.revision, e.released_at from public.matchmaking_push_devices d
  join public.matchmaking_push_events e on e.user_id = d.user_id
  where d.enabled and e.released_at >= d.notifications_since and e.released_at <= now()
    and e.released_at > now() - interval '24 hours'
    and public.matchmaking_push_session_active(d.session_id, d.user_id)
    and public.matchmaking_push_match_count(d.user_id, e.released_at) > 0
  on conflict (device_id, device_revision, released_at) do nothing;

  update public.matchmaking_push_deliveries j set status = 'skipped', lease_id = null, lease_until = null
  where j.status in ('pending', 'sending') and (j.released_at <= now() - interval '24 hours' or not exists (
    select 1 from public.matchmaking_push_devices d where d.id = j.device_id and d.revision = j.device_revision
      and d.enabled and j.released_at >= d.notifications_since
      and public.matchmaking_push_session_active(d.session_id, d.user_id)
      and public.matchmaking_push_match_count(d.user_id, j.released_at) > 0));

  update public.matchmaking_push_deliveries set status = 'failed', last_error = 'RETRY_LIMIT',
    lease_id = null, lease_until = null
  where status in ('pending', 'sending') and attempts >= 8 and (lease_until is null or lease_until < now());

  return query
  with candidates as (
    select j.id from public.matchmaking_push_deliveries j
    where j.status in ('pending', 'sending') and j.available_at <= now() and j.attempts < 8
      and (j.lease_until is null or j.lease_until < now())
    order by j.available_at, j.id for update skip locked limit least(100, greatest(1, coalesce(p_limit, 50)))
  )
  update public.matchmaking_push_deliveries j set status = 'sending', attempts = j.attempts + 1,
    lease_id = gen_random_uuid(), lease_until = now() + interval '3 minutes'
  from candidates c where j.id = c.id returning j.id, j.lease_id;
end;
$$;

create function public.get_matchmaking_push_delivery(p_delivery_id uuid, p_lease_id uuid)
returns table(device_token text, environment text, user_id uuid, match_count integer, released_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.device_token, d.environment, d.user_id,
    public.matchmaking_push_match_count(d.user_id, j.released_at), j.released_at
  from public.matchmaking_push_deliveries j join public.matchmaking_push_devices d on d.id = j.device_id
  where j.id = p_delivery_id and j.lease_id = p_lease_id and j.status = 'sending' and j.lease_until > now()
    and d.enabled and d.revision = j.device_revision and j.released_at >= d.notifications_since
    and j.released_at > now() - interval '24 hours'
    and public.matchmaking_push_session_active(d.session_id, d.user_id)
    and public.matchmaking_push_match_count(d.user_id, j.released_at) > 0;
$$;

create function public.finish_matchmaking_push_delivery(
  p_delivery_id uuid, p_lease_id uuid, p_outcome text, p_reason text default null, p_invalid_before timestamptz default null
) returns void language plpgsql security definer set search_path = '' as $$
declare v_job public.matchmaking_push_deliveries;
begin
  select * into v_job from public.matchmaking_push_deliveries
    where id = p_delivery_id and lease_id = p_lease_id and status = 'sending' for update;
  if not found then return; end if;
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'invalid', 'failed', 'skipped') then
    raise exception using errcode = '22023', message = 'INVALID_PUSH_OUTCOME';
  end if;
  if p_outcome = 'invalid' then
    update public.matchmaking_push_devices set enabled = false
    where id = v_job.device_id and revision = v_job.device_revision
      and (p_invalid_before is null or updated_at <= p_invalid_before);
  end if;
  update public.matchmaking_push_deliveries set
    status = case when p_outcome = 'retry' and attempts < 8 then 'pending'
      when p_outcome = 'invalid' or p_outcome = 'retry' then 'failed' else p_outcome end,
    available_at = now() + make_interval(secs => least(3600, (30 * power(2, attempts))::integer)),
    last_error = left(p_reason, 80), lease_id = null, lease_until = null,
    sent_at = case when p_outcome = 'sent' then now() else null end
  where id = p_delivery_id;
end;
$$;
revoke all on function public.claim_matchmaking_push_deliveries(integer),
  public.get_matchmaking_push_delivery(uuid,uuid),
  public.finish_matchmaking_push_delivery(uuid,uuid,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.claim_matchmaking_push_deliveries(integer),
  public.get_matchmaking_push_delivery(uuid,uuid),
  public.finish_matchmaking_push_delivery(uuid,uuid,text,text,timestamptz) to service_role;

notify pgrst, 'reload schema';
commit;
