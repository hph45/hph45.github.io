-- Reuse the single dashboard owner. No browser role needs access to the
-- underlying tables, and the public daily summary stays unchanged.
create function public.get_admin_zook_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.matchmaking_admin_access where user_id = (select auth.uid())
  ) then
    raise exception 'ADMIN_ONLY' using errcode = '42501';
  end if;

  return (
    with daily as (
      select d.puzzle, date '2026-12-15' + (d.puzzle - 1) as date,
        array_agg(coalesce(s.games, 0) order by b.bucket) as distribution
      -- Fill gaps only after recording started, through today's Pacific puzzle.
      from generate_series((select min(puzzle) from zook.daily_scores), zook.today()) d(puzzle)
      cross join generate_series(1, 7) b(bucket)
      -- Buckets 1–6 are wins. Bucket 7 is a loss after six guesses.
      left join zook.daily_scores s on s.puzzle = d.puzzle
        and s.won = (b.bucket <= 6) and s.guesses = least(b.bucket, 6)
      group by d.puzzle
    )
    select coalesce(jsonb_agg(to_jsonb(daily) order by puzzle desc), '[]'::jsonb)
    from daily
  );
end;
$$;

revoke all on function public.get_admin_zook_stats() from public, anon, authenticated;
grant execute on function public.get_admin_zook_stats() to authenticated;
notify pgrst, 'reload schema';
