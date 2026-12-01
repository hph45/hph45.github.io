begin;

create table public.matchmaking_round_schedule (
  week_start date primary key,
  release_at timestamptz not null
);
alter table public.matchmaking_round_schedule enable row level security;
revoke all on public.matchmaking_round_schedule from public, anon, authenticated;
grant select, insert, update on public.matchmaking_round_schedule to service_role;

insert into public.matchmaking_round_schedule (week_start, release_at)
values (date '2026-12-21', timestamptz '2026-12-25 00:00:00+00');

-- The release workflow sets released_at after assembling and reviewing the pair.
-- Keep drafts private and defer an early approval to the round's scheduled time.
create function public.apply_matchmaking_round_schedule()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.released_at := greatest(new.released_at, (
    select s.release_at from public.matchmaking_round_schedule s where s.week_start = new.week_start
  ));
  return new;
end;
$$;
revoke all on function public.apply_matchmaking_round_schedule() from public, anon, authenticated;
create trigger matchmaking_apply_round_schedule before insert or update of released_at, week_start
  on public.matchmaking_matches for each row when (new.released_at is not null)
  execute function public.apply_matchmaking_round_schedule();

commit;
