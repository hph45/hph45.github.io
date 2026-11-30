begin;

-- A recorded missed round remains outstanding until a subsequent introduction
-- is released, including a supplemental introduction in that same round.
create table public.matchmaking_missed_rounds (
  user_id uuid not null references public.matchmaking_profiles(user_id) on delete cascade,
  week_start date not null,
  primary key (user_id, week_start)
);
alter table public.matchmaking_missed_rounds enable row level security;
revoke all on public.matchmaking_missed_rounds from public, anon, authenticated;
grant select, insert on public.matchmaking_missed_rounds to service_role;

create view public.matchmaking_waiting_members with (security_invoker=true) as
select w.user_id, min(w.week_start) as waiting_since
from public.matchmaking_missed_rounds w
where not exists (
  select 1 from public.matchmaking_match_members mine
  join public.matchmaking_matches m on m.id=mine.match_id
  where mine.user_id=w.user_id and m.week_start>=w.week_start and m.released_at<=now()
    and exists (select 1 from public.matchmaking_match_members other
                where other.match_id=m.id and other.user_id<>mine.user_id
                and not public.matchmaking_pair_blocked(mine.user_id,other.user_id))
)
group by w.user_id;
revoke all on public.matchmaking_waiting_members from public, anon, authenticated;
grant select on public.matchmaking_waiting_members to service_role;

create or replace function public.get_my_matchmaking_introductions(
  p_before_released_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 24
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit integer := least(48, greatest(1, coalesce(p_limit, 24)));
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'SIGN_IN_REQUIRED';
  end if;
  if (p_before_released_at is null) <> (p_before_id is null) then
    raise exception using errcode = '22023', message = 'INVALID_MATCH_CURSOR';
  end if;
  return (
    with available as materialized (
      select m.*, mine.revealed_at, mine.member_notice,
        theirs.user_id as other_user_id, theirs.contact_via_email as other_contact_via_email
      from public.matchmaking_matches m
      join public.matchmaking_match_members mine on mine.match_id = m.id and mine.user_id = (select auth.uid())
      join public.matchmaking_match_members theirs on theirs.match_id = m.id and theirs.user_id <> mine.user_id
      where m.released_at <= now()
        and not public.matchmaking_pair_blocked(mine.user_id, theirs.user_id)
        and (select count(*) from public.matchmaking_match_members mm where mm.match_id = m.id) = 2
    ), page as materialized (
      select * from available
      where p_before_released_at is null or (released_at, id) < (p_before_released_at, p_before_id)
      order by released_at desc, id desc limit v_limit
    ), last_item as (
      select released_at, id from page order by released_at, id limit 1
    ), items as (
      select m.released_at, m.id, jsonb_build_object(
        'id', m.id, 'week_start', m.week_start, 'released_at', m.released_at,
        'intent', m.intent, 'reason', concat_ws(E'\n\n', m.reason, nullif(btrim(m.member_notice), '')),
        'revealed_at', m.revealed_at,
        'display_name', p.display_name, 'age', extract(year from age(current_date, p.birth_date))::integer,
        'city', p.city, 'region', p.region, 'country', p.country,
        'favorite_book_id', p.favorite_book_id, 'favorite_book', p.favorite_book, 'favorite_author', p.favorite_author,
        'favorite_book_2_id', p.favorite_book_2_id, 'favorite_book_2', p.favorite_book_2, 'favorite_author_2', p.favorite_author_2,
        'favorite_book_3_id', p.favorite_book_3_id, 'favorite_book_3', p.favorite_book_3, 'favorite_author_3', p.favorite_author_3,
        'current_book_id', p.current_book_id, 'current_book', p.current_book, 'current_author', p.current_author,
        'reader_pick_id', p.reader_pick_id, 'reader_pick', p.reader_pick, 'reader_pick_author', p.reader_pick_author,
        'friendship_interests', case when m.intent = 'friends' and 'friends' = any(p.intents) then p.friendship_interests else '' end,
        'business_about', case when m.intent = 'business_partners' and 'business_partners' = any(p.intents) then p.business_about else '' end,
        'business_skills', case when m.intent = 'business_partners' and 'business_partners' = any(p.intents) then p.business_skills else '' end,
        'business_seeking', case when m.intent = 'business_partners' and 'business_partners' = any(p.intents) then p.business_seeking else '' end,
        'business_linkedin_url', case when m.intent = 'business_partners' and 'business_partners' = any(p.intents) then p.business_linkedin_url else '' end,
        'instagram_handle', case when m.other_contact_via_email then null else p.instagram_handle end,
        'contact_email', case when (p.share_email_alongside_instagram or m.other_contact_via_email or p.instagram_handle is null)
          and p.share_email_with_matches then coalesce(p.match_contact_email, nullif(btrim(u.email), '')) else null end,
        'recommended_book', case when b.work_id is not null then jsonb_build_object(
          'work_id', b.work_id, 'title', b.title, 'author', b.author, 'reason', m.recommendation_reason) else null end
      ) as item
      from page m join public.matchmaking_profiles p on p.user_id = m.other_user_id
      join auth.users u on u.id = p.user_id
      left join public.matchmaking_books b on b.work_id = m.recommended_book_id
    )
    select jsonb_build_object(
      'items', coalesce((select jsonb_agg(item order by released_at desc, id desc) from items), '[]'::jsonb),
      'total_count', (select count(*) from available),
      'waiting_since', (select w.waiting_since from public.matchmaking_waiting_members w
        join public.matchmaking_profiles own on own.user_id=w.user_id and own.is_active
        where w.user_id=(select auth.uid())),
      'next_cursor', (select jsonb_build_object('released_at', l.released_at, 'id', l.id) from last_item l
        where exists (select 1 from available a where (a.released_at, a.id) < (l.released_at, l.id)))
    )
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
