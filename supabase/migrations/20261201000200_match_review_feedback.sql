begin;

alter table public.matchmaking_match_reviews
  add column feedback text check (char_length(feedback) between 1 and 150);

create or replace function public.get_my_matchmaking_match_review(p_match_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  reviewer uuid := auth.uid();
begin
  if reviewer is null then
    raise exception using errcode = '42501', message = 'SIGN_IN_REQUIRED';
  end if;
  if not exists (
    select 1 from public.matchmaking_matches m
    join public.matchmaking_match_members mine on mine.match_id = m.id and mine.user_id = reviewer
    join public.matchmaking_match_members other on other.match_id = m.id and other.user_id <> reviewer
    where m.id = p_match_id and m.released_at <= now()
      and (select count(*) from public.matchmaking_match_members mm where mm.match_id = m.id) = 2
      and not public.matchmaking_pair_blocked(reviewer, other.user_id)
  ) then
    raise exception using errcode = '42501', message = 'MATCH_REVIEW_NOT_AVAILABLE';
  end if;
  return (select jsonb_build_object(
    'response_status', r.response_status, 'compatibility_rating', r.compatibility_rating,
    'book_rating', r.book_rating, 'recommended_book_id', r.recommended_book_id,
    'feedback', r.feedback, 'updated_at', r.updated_at)
    from public.matchmaking_match_reviews r where r.match_id = p_match_id and r.user_id = reviewer);
end;
$$;

-- The original RPCs still save ratings and contact response independently.
-- Patch only optional answers the reviewer changed, within the same transaction.
create function public.save_matchmaking_match_review(
  p_match_id uuid, p_compatibility_rating integer, p_book_rating integer,
  p_recommended_book_id text, p_changes jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved jsonb;
  note text;
begin
  if jsonb_typeof(p_changes) is distinct from 'object'
    or (p_changes - 'feedback' - 'response_status') <> '{}'::jsonb
    or (p_changes ? 'feedback' and jsonb_typeof(p_changes->'feedback') not in ('string', 'null'))
    or (p_changes ? 'response_status' and jsonb_typeof(p_changes->'response_status') not in ('string', 'null')) then
    raise exception using errcode = '22023', message = 'INVALID_MATCH_REVIEW_CHANGES';
  end if;

  if p_changes ? 'response_status' then
    saved := public.save_matchmaking_match_review(p_match_id, p_compatibility_rating,
      p_book_rating, p_recommended_book_id, p_changes->>'response_status');
  else
    saved := public.save_matchmaking_match_review(p_match_id, p_compatibility_rating,
      p_book_rating, p_recommended_book_id);
  end if;

  if p_changes ? 'feedback' then
    note := nullif(btrim(p_changes->>'feedback', E' \t\n\r'), '');
    if (saved->>'feedback') is distinct from note then
      update public.matchmaking_match_reviews set feedback = note, updated_at = now()
        where match_id = p_match_id and user_id = (select auth.uid());
      return public.get_my_matchmaking_match_review(p_match_id);
    end if;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_matchmaking_match_review(uuid, integer, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_matchmaking_match_review(uuid, integer, integer, text, jsonb) to authenticated;

create or replace view public.matchmaking_nonreview_reviews with (security_invoker = true) as
  select f.* from public.matchmaking_match_reviews f
  where not exists (select 1 from public.matchmaking_review_accounts r where r.user_id = f.user_id);

notify pgrst, 'reload schema';
commit;
