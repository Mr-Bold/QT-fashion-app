-- Run once after 20261216_owner_moments.sql.
-- Private originals stay in a private bucket; public copies are stored separately.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'owner-moments-private',
    'owner-moments-private',
    false,
    104857600,
    array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime']
  ),
  (
    'owner-moments-public',
    'owner-moments-public',
    true,
    104857600,
    array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime']
  )
on conflict (id) do update
set name = excluded.name,
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

alter table public.owner_moment_media
  add column if not exists storage_path text,
  add column if not exists public_storage_path text;

alter table public.owner_moment_media
  drop constraint if exists owner_moment_media_storage_path_owner_post_check,
  drop constraint if exists owner_moment_media_public_path_owner_post_check;

alter table public.owner_moment_media
  add constraint owner_moment_media_storage_path_owner_post_check
    check (
      storage_path is null
      or storage_path like owner_id::text || '/' || post_id::text || '/%'
    ),
  add constraint owner_moment_media_public_path_owner_post_check
    check (
      public_storage_path is null
      or public_storage_path like owner_id::text || '/' || post_id::text || '/%'
    );

-- Existing media was stored outside Supabase and cannot be served by these buckets.
-- Keep its draft metadata visible so the owner can remove it and re-upload if needed.
-- External provider files, if any, must be removed from those providers separately.
update public.owner_moment_posts post
set visibility = 'private',
    status = 'draft',
    published_at = null,
    updated_at = now()
where post.status = 'published'
  and not exists (
    select 1
    from public.owner_moment_media media
    where media.post_id = post.id
      and media.public_storage_path is not null
  );

drop function if exists public.get_owner_moment_drive_status();
drop function if exists public.consume_owner_moment_oauth_state(text);
drop function if exists public.get_public_owner_moments(text);
drop function if exists public.publish_owner_moment_post(uuid);
drop table if exists public.owner_moment_oauth_states;
drop table if exists public.owner_moment_drive_connections;

alter table public.owner_moment_media
  drop column if exists drive_file_id,
  drop column if exists cloudinary_public_id,
  drop column if exists cloudinary_secure_url;

grant insert, update on public.owner_moment_media to authenticated;

drop policy if exists owners_create_moment_media on public.owner_moment_media;
create policy owners_create_moment_media on public.owner_moment_media
for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and storage_path like owner_id::text || '/' || post_id::text || '/%'
  and public_storage_path is null
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id = owner_moment_media.post_id
      and post.owner_id = owner_moment_media.owner_id
      and post.status = 'draft'
  )
);

drop policy if exists owners_update_moment_media on public.owner_moment_media;
create policy owners_update_moment_media on public.owner_moment_media
for update to authenticated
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
)
with check (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
  and storage_path like owner_id::text || '/' || post_id::text || '/%'
  and (
    public_storage_path is null
    or public_storage_path like owner_id::text || '/' || post_id::text || '/%'
  )
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id = owner_moment_media.post_id
      and post.owner_id = owner_moment_media.owner_id
      and post.status = 'draft'
  )
);

drop policy if exists owners_read_moment_private_storage on storage.objects;
create policy owners_read_moment_private_storage on storage.objects
for select to authenticated
using (
  bucket_id = 'owner-moments-private'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists owners_upload_moment_private_storage on storage.objects;
create policy owners_upload_moment_private_storage on storage.objects
for insert to authenticated
with check (
  bucket_id = 'owner-moments-private'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id::text = (storage.foldername(name))[2]
      and post.owner_id = (select auth.uid())
      and post.status = 'draft'
  )
);

drop policy if exists owners_delete_moment_private_storage on storage.objects;
create policy owners_delete_moment_private_storage on storage.objects
for delete to authenticated
using (
  bucket_id = 'owner-moments-private'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists owners_upload_moment_public_storage on storage.objects;
create policy owners_upload_moment_public_storage on storage.objects
for insert to authenticated
with check (
  bucket_id = 'owner-moments-public'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id::text = (storage.foldername(name))[2]
      and post.owner_id = (select auth.uid())
      and post.status = 'draft'
  )
);

drop policy if exists owners_select_moment_public_storage on storage.objects;
create policy owners_select_moment_public_storage on storage.objects
for select to authenticated
using (
  bucket_id = 'owner-moments-public'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists owners_update_moment_public_storage on storage.objects;
create policy owners_update_moment_public_storage on storage.objects
for update to authenticated
using (
  bucket_id = 'owner-moments-public'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id::text = (storage.foldername(name))[2]
      and post.owner_id = (select auth.uid())
      and post.status = 'draft'
  )
)
with check (
  bucket_id = 'owner-moments-public'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.owner_moment_posts post
    where post.id::text = (storage.foldername(name))[2]
      and post.owner_id = (select auth.uid())
      and post.status = 'draft'
  )
);

drop policy if exists owners_delete_moment_public_storage on storage.objects;
create policy owners_delete_moment_public_storage on storage.objects
for delete to authenticated
using (
  bucket_id = 'owner-moments-public'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create function public.publish_owner_moment_post(p_post_id uuid)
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
    where media.storage_path is not null
      and media.public_storage_path is not null
      and exists (
        select 1
        from storage.objects object
        where object.bucket_id = 'owner-moments-public'
          and object.name = media.public_storage_path
      )
  )
  into media_count, verified_media_count
  from public.owner_moment_media media
  where media.owner_id = target_owner_id
    and media.post_id = p_post_id;

  if media_count = 0 or media_count <> verified_media_count then
    raise exception 'Add at least one uploaded public image or video before publishing.';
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

create function public.get_public_owner_moments(p_slug text)
returns table (
  display_name text,
  bio text,
  post_id uuid,
  caption text,
  published_at timestamptz,
  media_type text,
  public_storage_path text,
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
    media.public_storage_path,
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
   and media.public_storage_path is not null
  where p.slug = lower(btrim(p_slug))
  order by post.published_at desc, media.display_order asc
  limit 300;
$$;

revoke all on function public.get_public_owner_moments(text) from public;
grant execute on function public.get_public_owner_moments(text) to anon, authenticated;
