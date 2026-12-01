begin;

alter table public.matchmaking_profiles
  drop constraint matchmaking_profiles_location_preference_check,
  add constraint matchmaking_profiles_location_preference_check
    check (location_preference in ('same_city', 'radius', 'same_country', 'anywhere'));

-- Profile countries are populated from the selected city by the database.
create function public.matchmaking_match_within_country(p_match_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select not exists (
    select 1 from public.matchmaking_match_members mine
    join public.matchmaking_profiles p on p.user_id = mine.user_id
    join public.matchmaking_match_members other on other.match_id = mine.match_id and other.user_id <> mine.user_id
    join public.matchmaking_profiles partner on partner.user_id = other.user_id
    where mine.match_id = p_match_id and p.location_preference = 'same_country' and p.country <> partner.country
  );
$$;
revoke all on function public.matchmaking_match_within_country(uuid) from public, anon, authenticated;

create function public.guard_matchmaking_country()
returns trigger language plpgsql security definer set search_path = '' as $$
declare target_match uuid;
begin
  if tg_table_name = 'matchmaking_matches' then
    if new.released_at is null then return null; end if;
    if tg_op = 'UPDATE' and old.released_at is not distinct from new.released_at then return null; end if;
    target_match := new.id;
  else
    target_match := new.match_id;
    if not exists (select 1 from public.matchmaking_matches where id = target_match and released_at is not null) then return null; end if;
  end if;
  -- Serialize approval with profile edits so an early-scheduled pair is also
  -- checked when someone changes their country or opts in before the drop.
  perform p.user_id from public.matchmaking_match_members mm
    join public.matchmaking_profiles p on p.user_id = mm.user_id
    where mm.match_id = target_match order by p.user_id for share of p;
  if not public.matchmaking_match_within_country(target_match) then
    raise exception using errcode = '23514', message = 'MATCH_OUTSIDE_COUNTRY';
  end if;
  return null;
end;
$$;
revoke all on function public.guard_matchmaking_country() from public, anon, authenticated;
create trigger matchmaking_country_release after insert or update of released_at on public.matchmaking_matches
  for each row execute function public.guard_matchmaking_country();
create trigger matchmaking_country_members after insert or update of match_id, user_id on public.matchmaking_match_members
  for each row execute function public.guard_matchmaking_country();

create function public.recheck_upcoming_matchmaking_countries()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.matchmaking_matches m set released_at = null
    from public.matchmaking_match_members mine
    where mine.user_id = new.user_id and mine.match_id = m.id and m.released_at > clock_timestamp()
      and not public.matchmaking_match_within_country(m.id);
  return null;
end;
$$;
revoke all on function public.recheck_upcoming_matchmaking_countries() from public, anon, authenticated;
create trigger matchmaking_country_profile_edit after update on public.matchmaking_profiles
  for each row when (old.country is distinct from new.country or
    (new.location_preference = 'same_country' and old.location_preference is distinct from new.location_preference))
  execute function public.recheck_upcoming_matchmaking_countries();

commit;
