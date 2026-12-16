-- Only daily score buckets are retained. A receipt has no score or account
-- attached and is only needed while submissions for that puzzle are open.
create schema zook;
revoke all on schema zook from public, anon, authenticated;

create table zook.daily_scores (
  puzzle integer not null check (puzzle > 0),
  won boolean not null,
  guesses smallint not null check (guesses between 1 and 6 and (won or guesses = 6)),
  games bigint not null check (games > 0),
  primary key (puzzle, won, guesses)
);

create table zook.receipts (
  puzzle integer not null,
  receipt uuid not null,
  primary key (puzzle, receipt)
);

alter table zook.daily_scores enable row level security;
alter table zook.receipts enable row level security;
revoke all on zook.daily_scores, zook.receipts from public, anon, authenticated;

-- Match the Pacific calendar in zook/game.js, including daylight saving.
create function zook.today() returns integer
language sql stable set search_path = '' as $$
  select (statement_timestamp() at time zone 'America/Los_Angeles')::date - date '2026-12-15' + 1;
$$;

create function public.record_zook_result(
  p_puzzle integer, p_receipt uuid, p_won boolean, p_guesses integer
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_puzzle is distinct from zook.today() or p_puzzle < 1
     or p_receipt is null or p_won is null or p_guesses is null
     or p_guesses not between 1 and 6 or (not p_won and p_guesses <> 6) then
    raise exception 'Invalid daily result' using errcode = '22023';
  end if;

  delete from zook.receipts where puzzle < p_puzzle;
  insert into zook.receipts (puzzle, receipt) values (p_puzzle, p_receipt)
    on conflict do nothing;
  if found then
    insert into zook.daily_scores as scores (puzzle, won, guesses, games)
      values (p_puzzle, p_won, p_guesses, 1)
      on conflict (puzzle, won, guesses) do update set games = scores.games + 1;
  end if;
end;
$$;

create function public.get_zook_stats() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'puzzle', zook.today(),
    'played', coalesce(sum(games), 0),
    'wins', coalesce(sum(games) filter (where won), 0),
    'winning_guesses', coalesce(sum(games * guesses) filter (where won), 0)
  )
  from zook.daily_scores where puzzle = zook.today();
$$;

revoke all on function zook.today() from public, anon, authenticated;
revoke all on function public.record_zook_result(integer, uuid, boolean, integer),
  public.get_zook_stats() from public, anon, authenticated;
grant execute on function public.record_zook_result(integer, uuid, boolean, integer),
  public.get_zook_stats() to anon;
notify pgrst, 'reload schema';
