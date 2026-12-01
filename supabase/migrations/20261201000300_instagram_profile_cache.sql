-- One shared refresh reservation for the club's public Instagram profile.
create table if not exists public.instagram_profile_cache (
  singleton boolean primary key default true check (singleton),
  next_check_at timestamptz not null default '-infinity',
  profile jsonb check (jsonb_typeof(profile) = 'object')
);
alter table public.instagram_profile_cache enable row level security;
revoke all on public.instagram_profile_cache from public, anon, authenticated;
grant select, update on public.instagram_profile_cache to service_role;
insert into public.instagram_profile_cache (singleton) values (true) on conflict do nothing;

-- Database-only installs use the bundled photos. On Supabase, cache expiring Instagram thumbnails in Storage.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('instagram-profile-media', 'instagram-profile-media', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end $$;
