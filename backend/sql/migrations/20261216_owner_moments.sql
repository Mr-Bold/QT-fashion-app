create table public.owner_moment_profiles (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  slug text not null unique
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$'),
  display_name text not null check (length(btrim(display_name)) between 1 and 80),
  bio text not null default '' check (char_length(bio) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.owner_moment_posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  caption text not null default '' check (char_length(caption) <= 2200),
  visibility text not null default 'private'
    check (visibility in ('private', 'public')),
  status text not null default 'draft'
    check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique (owner_id, id),
  check (
    (status = 'published' and visibility = 'public' and published_at is not null)
    or (status <> 'published' and published_at is null)
  )
);

create index owner_moment_posts_owner_created_idx
  on public.owner_moment_posts (owner_id, created_at desc);
create index owner_moment_posts_public_feed_idx
  on public.owner_moment_posts (owner_id, published_at desc)
  where visibility = 'public' and status = 'published';

create table public.owner_moment_media (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  post_id uuid not null,
  media_type text not null check (media_type in ('image', 'video')),
  mime_type text not null
    check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime')),
  file_name text not null check (char_length(file_name) between 1 and 255),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 104857600),
  display_order smallint not null default 0 check (display_order between 0 and 9),
  drive_file_id text not null unique check (length(drive_file_id) between 1 and 256),
  cloudinary_public_id text unique,
  cloudinary_secure_url text
    check (
      cloudinary_secure_url is null
      or cloudinary_secure_url ~ '^https://res[.]cloudinary[.]com/[A-Za-z0-9_-]+/(image|video)/upload/'
    ),
  created_at timestamptz not null default now(),
  foreign key (owner_id, post_id)
    references public.owner_moment_posts(owner_id, id) on delete cascade,
  unique (post_id, display_order)
);

create index owner_moment_media_post_idx
  on public.owner_moment_media (owner_id, post_id, display_order);

create or replace function public.enforce_owner_moment_media_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  post_status text;
  existing_count integer;
  existing_video boolean;
begin
  select post.status
  into post_status
  from public.owner_moment_posts post
  where post.id = new.post_id
    and post.owner_id = new.owner_id
  for update;

  if post_status is distinct from 'draft' then
    raise exception 'Media can only be added to a saved draft.';
  end if;

  if (
    (new.media_type = 'image' and (
      new.mime_type not in ('image/jpeg', 'image/png', 'image/webp')
      or new.file_size_bytes > 15728640
    ))
    or (new.media_type = 'video' and (
      new.mime_type not in ('video/mp4', 'video/webm', 'video/quicktime')
      or new.file_size_bytes > 104857600
    ))
  ) then
    raise exception 'The media format or file size is not supported.';
  end if;

  select count(*), coalesce(bool_or(media.media_type = 'video'), false)
  into existing_count, existing_video
  from public.owner_moment_media media
  where media.owner_id = new.owner_id
    and media.post_id = new.post_id;

  if existing_count >= 10
    or (new.media_type = 'video' and existing_count > 0)
    or (new.media_type = 'image' and existing_video) then
    raise exception 'A post can contain up to 10 photos or one video.';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_owner_moment_media_limits() from public;

create trigger enforce_owner_moment_media_limits
before insert on public.owner_moment_media
for each row execute function public.enforce_owner_moment_media_limits();

create table public.owner_moment_drive_connections (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  drive_email text not null,
  drive_folder_id text not null,
  refresh_token_ciphertext text not null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.owner_moment_oauth_states (
  state_hash text primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null
);

alter table public.owner_moment_profiles enable row level security;
alter table public.owner_moment_posts enable row level security;
alter table public.owner_moment_media enable row level security;
alter table public.owner_moment_drive_connections enable row level security;
alter table public.owner_moment_oauth_states enable row level security;

revoke all on public.owner_moment_profiles from anon, authenticated;
revoke all on public.owner_moment_posts from anon, authenticated;
revoke all on public.owner_moment_media from anon, authenticated;
revoke all on public.owner_moment_drive_connections from anon, authenticated;
revoke all on public.owner_moment_oauth_states from anon, authenticated;

grant select, insert, update, delete on public.owner_moment_profiles to authenticated;
grant select, insert, update, delete on public.owner_moment_posts to authenticated;
grant select, delete on public.owner_moment_media to authenticated;
grant all on public.owner_moment_profiles to service_role;
grant all on public.owner_moment_posts to service_role;
grant all on public.owner_moment_media to service_role;
grant all on public.owner_moment_drive_connections to service_role;
grant all on public.owner_moment_oauth_states to service_role;

create policy owners_manage_moment_profile on public.owner_moment_profiles
for all to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
)
with check (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
);

create policy owners_manage_moment_posts on public.owner_moment_posts
for select to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
);

create policy owners_create_moment_drafts on public.owner_moment_posts
for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and status = 'draft'
);

create policy owners_update_moment_drafts on public.owner_moment_posts
for update to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and status = 'draft'
)
with check (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and status = 'draft'
);

create policy owners_delete_moment_posts on public.owner_moment_posts
for delete to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and status = 'draft'
);

create policy owners_manage_moment_media on public.owner_moment_media
for select to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
);

create policy owners_delete_moment_media on public.owner_moment_media
for delete to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id = owner_moment_media.post_id
      and post.owner_id = owner_moment_media.owner_id
      and post.status = 'draft'
  )
);

create or replace function public.get_owner_moment_drive_status()
returns table (connected boolean, drive_email text)
language sql
stable
security definer
set search_path = ''
as $$
  select c.owner_id is not null, c.drive_email
  from (select (select auth.uid()) as owner_id) owner_context
  left join public.owner_moment_drive_connections c
    on c.owner_id = owner_context.owner_id
  where (select public.is_active_shop_owner());
$$;

revoke all on function public.get_owner_moment_drive_status() from public, anon;
grant execute on function public.get_owner_moment_drive_status() to authenticated;

create or replace function public.consume_owner_moment_oauth_state(p_state_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_owner_id uuid;
begin
  delete from public.owner_moment_oauth_states s
  where s.state_hash = p_state_hash
    and s.expires_at > now()
  returning s.owner_id into matched_owner_id;

  return matched_owner_id;
end;
$$;

revoke all on function public.consume_owner_moment_oauth_state(text) from public, anon, authenticated;
grant execute on function public.consume_owner_moment_oauth_state(text) to service_role;

create or replace function public.get_public_owner_moments(p_slug text)
returns table (
  display_name text,
  bio text,
  post_id uuid,
  caption text,
  published_at timestamptz,
  media_type text,
  media_url text,
  display_order smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.display_name,
    p.bio,
    post.id,
    post.caption,
    post.published_at,
    media.media_type,
    media.cloudinary_secure_url,
    media.display_order
  from public.owner_moment_profiles p
  join public.profiles owner_profile
    on owner_profile.id = p.owner_id
   and owner_profile.role = 'owner'
   and owner_profile.is_active = true
  join public.owner_moment_posts post
    on post.owner_id = p.owner_id
   and post.visibility = 'public'
   and post.status = 'published'
  join public.owner_moment_media media
    on media.owner_id = post.owner_id
   and media.post_id = post.id
   and media.cloudinary_secure_url is not null
  where p.slug = lower(btrim(p_slug))
  order by post.published_at desc, media.display_order asc
  limit 300;
$$;

revoke all on function public.get_public_owner_moments(text) from public;
grant execute on function public.get_public_owner_moments(text) to anon, authenticated;

create or replace function public.get_public_owner_moment_profile(p_slug text)
returns table (display_name text, bio text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.display_name, p.bio
  from public.owner_moment_profiles p
  join public.profiles owner_profile
    on owner_profile.id = p.owner_id
   and owner_profile.role = 'owner'
   and owner_profile.is_active = true
  where p.slug = lower(btrim(p_slug));
$$;

revoke all on function public.get_public_owner_moment_profile(text) from public;
grant execute on function public.get_public_owner_moment_profile(text) to anon, authenticated;

create or replace function public.publish_owner_moment_post(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_owner_id uuid := (select auth.uid());
  media_count integer;
  verified_media_count integer;
begin
  if not public.is_active_shop_owner() then
    raise exception 'Only an active shop owner can publish Moments.';
  end if;

  select count(*), count(*) filter (
    where media.cloudinary_public_id is not null
      and media.cloudinary_secure_url ~ '^https://res[.]cloudinary[.]com/[A-Za-z0-9_-]+/(image|video)/upload/'
  )
  into media_count, verified_media_count
  from public.owner_moment_media media
  where media.owner_id = target_owner_id
    and media.post_id = p_post_id;

  if media_count = 0 or media_count <> verified_media_count then
    raise exception 'Add at least one verified public image or video before publishing.';
  end if;

  update public.owner_moment_posts post
  set visibility = 'public',
      status = 'published',
      published_at = coalesce(post.published_at, now()),
      updated_at = now()
  where post.id = p_post_id
    and post.owner_id = target_owner_id
    and post.status = 'draft';

  if not found then
    raise exception 'Draft not found or it is not available to publish.';
  end if;
end;
$$;

revoke all on function public.publish_owner_moment_post(uuid) from public, anon;
grant execute on function public.publish_owner_moment_post(uuid) to authenticated;

