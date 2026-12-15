-- Run after 20261217_owner_moments_supabase_storage.sql.

alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('owner', 'shopper'));
alter table public.profiles
  alter column role set default 'owner';

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_role text;
begin
  account_role := case
    when new.raw_user_meta_data ->> 'account_type' = 'shopper' then 'shopper'
    else 'owner'
  end;

  insert into public.profiles (id, owner_id, full_name, email, phone, role, is_active)
  values (
    new.id,
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      split_part(coalesce(new.email, 'Fashion Connect user'), '@', 1)
    ),
    new.email,
    new.phone,
    account_role,
    true
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public;

alter table public.owner_moment_profiles
  add column if not exists public_phone text not null default '',
  add column if not exists public_whatsapp text not null default '',
  add column if not exists public_email text not null default '',
  add column if not exists contact_form_enabled boolean not null default false;

alter table public.owner_moment_profiles
  drop constraint if exists owner_moment_profiles_public_phone_length_check,
  drop constraint if exists owner_moment_profiles_public_whatsapp_length_check,
  drop constraint if exists owner_moment_profiles_public_email_length_check;
alter table public.owner_moment_profiles
  add constraint owner_moment_profiles_public_phone_length_check
    check (char_length(public_phone) <= 32),
  add constraint owner_moment_profiles_public_whatsapp_length_check
    check (char_length(public_whatsapp) <= 32),
  add constraint owner_moment_profiles_public_email_length_check
    check (char_length(public_email) <= 254);

create table if not exists public.owner_moment_post_likes (
  owner_id uuid not null,
  post_id uuid not null,
  shopper_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, shopper_id),
  foreign key (owner_id, post_id)
    references public.owner_moment_posts(owner_id, id) on delete cascade
);

create table if not exists public.owner_moment_comments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  post_id uuid not null,
  shopper_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now(),
  foreign key (owner_id, post_id)
    references public.owner_moment_posts(owner_id, id) on delete cascade
);

create table if not exists public.owner_moment_shop_follows (
  owner_id uuid not null references public.owner_moment_profiles(owner_id) on delete cascade,
  shopper_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, shopper_id),
  check (owner_id <> shopper_id)
);

create table if not exists public.owner_moment_post_favorites (
  owner_id uuid not null,
  post_id uuid not null,
  shopper_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, shopper_id),
  foreign key (owner_id, post_id)
    references public.owner_moment_posts(owner_id, id) on delete cascade
);

create table if not exists public.owner_moment_contact_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owner_moment_profiles(owner_id) on delete cascade,
  shopper_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  status text not null default 'new' check (status in ('new', 'handled')),
  created_at timestamptz not null default now()
);

create index if not exists owner_moment_likes_post_idx
  on public.owner_moment_post_likes (owner_id, post_id);
create index if not exists owner_moment_comments_post_idx
  on public.owner_moment_comments (owner_id, post_id, created_at desc);
create index if not exists owner_moment_follows_shopper_idx
  on public.owner_moment_shop_follows (shopper_id, created_at desc);
create index if not exists owner_moment_favorites_shopper_idx
  on public.owner_moment_post_favorites (shopper_id, created_at desc);
create index if not exists owner_moment_contact_inbox_idx
  on public.owner_moment_contact_messages (owner_id, status, created_at desc);

alter table public.owner_moment_post_likes enable row level security;
alter table public.owner_moment_comments enable row level security;
alter table public.owner_moment_shop_follows enable row level security;
alter table public.owner_moment_post_favorites enable row level security;
alter table public.owner_moment_contact_messages enable row level security;

revoke all on public.owner_moment_post_likes from anon, authenticated;
revoke all on public.owner_moment_comments from anon, authenticated;
revoke all on public.owner_moment_shop_follows from anon, authenticated;
revoke all on public.owner_moment_post_favorites from anon, authenticated;
revoke all on public.owner_moment_contact_messages from anon, authenticated;
grant select, insert, delete on public.owner_moment_post_likes to authenticated;
grant select, insert, delete on public.owner_moment_comments to authenticated;
grant select, insert, delete on public.owner_moment_shop_follows to authenticated;
grant select, insert, delete on public.owner_moment_post_favorites to authenticated;
grant select on public.owner_moment_contact_messages to authenticated;
grant update (status) on public.owner_moment_contact_messages to authenticated;
grant all on public.owner_moment_post_likes to service_role;
grant all on public.owner_moment_comments to service_role;
grant all on public.owner_moment_shop_follows to service_role;
grant all on public.owner_moment_post_favorites to service_role;
grant all on public.owner_moment_contact_messages to service_role;

create or replace function public.is_public_moment_post(
  p_owner_id uuid,
  p_post_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.owner_moment_posts post
    join public.profiles owner_profile on owner_profile.id = post.owner_id
    where post.id = p_post_id
      and post.owner_id = p_owner_id
      and post.visibility = 'public'
      and post.status = 'published'
      and owner_profile.role = 'owner'
      and owner_profile.is_active = true
  );
$$;

create or replace function public.is_active_public_moment_shop(p_owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.owner_moment_profiles page
    join public.profiles owner_profile on owner_profile.id = page.owner_id
    where page.owner_id = p_owner_id
      and owner_profile.role = 'owner'
      and owner_profile.is_active = true
  );
$$;

revoke all on function public.is_public_moment_post(uuid, uuid) from public, anon;
revoke all on function public.is_active_public_moment_shop(uuid) from public, anon;
grant execute on function public.is_public_moment_post(uuid, uuid) to authenticated;
grant execute on function public.is_active_public_moment_shop(uuid) to authenticated;

create or replace function public.broadcast_public_moment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  should_broadcast boolean := false;
begin
  if tg_op = 'INSERT' then
    should_broadcast := new.visibility = 'public' and new.status = 'published';
  elsif tg_op = 'UPDATE' then
    should_broadcast :=
      (old.visibility = 'public' and old.status = 'published')
      or (new.visibility = 'public' and new.status = 'published');
  end if;

  if should_broadcast then
    perform realtime.send(
      payload => jsonb_build_object(
        'owner_id', new.owner_id,
        'post_id', new.id
      ),
      event => 'moment_changed',
      topic => 'public-moment-feed',
      private => false
    );
  end if;
  return new;
end;
$$;

revoke all on function public.broadcast_public_moment_change() from public, anon, authenticated;

drop trigger if exists broadcast_public_moment_change on public.owner_moment_posts;
create trigger broadcast_public_moment_change
after insert or update on public.owner_moment_posts
for each row execute function public.broadcast_public_moment_change();

drop policy if exists shoppers_read_own_moment_likes on public.owner_moment_post_likes;
create policy shoppers_read_own_moment_likes on public.owner_moment_post_likes
for select to authenticated
using (shopper_id = (select auth.uid()));

drop policy if exists shoppers_like_public_moment_posts on public.owner_moment_post_likes;
create policy shoppers_like_public_moment_posts on public.owner_moment_post_likes
for insert to authenticated
with check (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
  and (select public.is_public_moment_post(
    owner_moment_post_likes.owner_id,
    owner_moment_post_likes.post_id
  ))
);

drop policy if exists shoppers_unlike_moment_posts on public.owner_moment_post_likes;
create policy shoppers_unlike_moment_posts on public.owner_moment_post_likes
for delete to authenticated
using (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
);

drop policy if exists shoppers_comment_on_public_moment_posts on public.owner_moment_comments;
drop policy if exists shoppers_and_owners_read_moment_comments on public.owner_moment_comments;
create policy shoppers_and_owners_read_moment_comments on public.owner_moment_comments
for select to authenticated
using (
  shopper_id = (select auth.uid())
  or (
    owner_id = (select auth.uid())
    and (select public.is_active_shop_owner())
  )
);

create policy shoppers_comment_on_public_moment_posts on public.owner_moment_comments
for insert to authenticated
with check (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
  and (select public.is_public_moment_post(
    owner_moment_comments.owner_id,
    owner_moment_comments.post_id
  ))
);

drop policy if exists shoppers_or_owners_delete_moment_comments on public.owner_moment_comments;
create policy shoppers_or_owners_delete_moment_comments on public.owner_moment_comments
for delete to authenticated
using (
  shopper_id = (select auth.uid())
  or (
    owner_id = (select auth.uid())
    and (select public.is_active_shop_owner())
  )
);

drop policy if exists shoppers_follow_active_moment_shops on public.owner_moment_shop_follows;
drop policy if exists shoppers_read_own_moment_follows on public.owner_moment_shop_follows;
create policy shoppers_read_own_moment_follows on public.owner_moment_shop_follows
for select to authenticated
using (shopper_id = (select auth.uid()));

create policy shoppers_follow_active_moment_shops on public.owner_moment_shop_follows
for insert to authenticated
with check (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
  and (select public.is_active_public_moment_shop(owner_moment_shop_follows.owner_id))
);

drop policy if exists shoppers_unfollow_moment_shops on public.owner_moment_shop_follows;
create policy shoppers_unfollow_moment_shops on public.owner_moment_shop_follows
for delete to authenticated
using (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
);

drop policy if exists shoppers_save_public_moment_posts on public.owner_moment_post_favorites;
drop policy if exists shoppers_read_own_moment_favorites on public.owner_moment_post_favorites;
create policy shoppers_read_own_moment_favorites on public.owner_moment_post_favorites
for select to authenticated
using (shopper_id = (select auth.uid()));

create policy shoppers_save_public_moment_posts on public.owner_moment_post_favorites
for insert to authenticated
with check (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
  and (select public.is_public_moment_post(
    owner_moment_post_favorites.owner_id,
    owner_moment_post_favorites.post_id
  ))
);

drop policy if exists shoppers_remove_saved_moment_posts on public.owner_moment_post_favorites;
create policy shoppers_remove_saved_moment_posts on public.owner_moment_post_favorites
for delete to authenticated
using (
  shopper_id = (select auth.uid())
  and exists (
    select 1 from public.profiles shopper
    where shopper.id = (select auth.uid())
      and shopper.role in ('owner', 'shopper')
      and shopper.is_active = true
  )
);

drop policy if exists owners_read_moment_contact_messages on public.owner_moment_contact_messages;
create policy owners_read_moment_contact_messages on public.owner_moment_contact_messages
for select to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
);

drop policy if exists owners_update_moment_contact_messages on public.owner_moment_contact_messages;
create policy owners_update_moment_contact_messages on public.owner_moment_contact_messages
for update to authenticated
using (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
)
with check (
  owner_id = (select auth.uid())
  and (select public.is_active_shop_owner())
);

drop function if exists public.get_public_owner_moment_profile(text);
create function public.get_public_owner_moment_profile(p_slug text)
returns table (
  owner_id uuid,
  slug text,
  display_name text,
  bio text,
  public_phone text,
  public_whatsapp text,
  public_email text,
  contact_form_enabled boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    page.owner_id,
    page.slug,
    page.display_name,
    page.bio,
    page.public_phone,
    page.public_whatsapp,
    page.public_email,
    page.contact_form_enabled
  from public.owner_moment_profiles page
  join public.profiles owner_profile on owner_profile.id = page.owner_id
  where page.slug = lower(btrim(p_slug))
    and owner_profile.role = 'owner'
    and owner_profile.is_active = true;
$$;

revoke all on function public.get_public_owner_moment_profile(text) from public;
grant execute on function public.get_public_owner_moment_profile(text) to anon, authenticated;

create or replace function public.get_public_moment_feed(
  p_slug text default null,
  p_limit integer default 40,
  p_offset integer default 0
)
returns table (
  owner_id uuid,
  owner_slug text,
  owner_name text,
  owner_bio text,
  public_phone text,
  public_whatsapp text,
  public_email text,
  contact_form_enabled boolean,
  post_id uuid,
  caption text,
  published_at timestamptz,
  media_type text,
  public_storage_path text,
  display_order smallint,
  like_count bigint,
  comment_count bigint,
  viewer_liked boolean,
  viewer_following boolean,
  viewer_favorited boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with visible_posts as (
    select
      page.owner_id,
      page.slug as owner_slug,
      page.display_name as owner_name,
      page.bio as owner_bio,
      page.public_phone,
      page.public_whatsapp,
      page.public_email,
      page.contact_form_enabled,
      post.id as post_id,
      post.caption,
      post.published_at
    from public.owner_moment_posts post
    join public.owner_moment_profiles page on page.owner_id = post.owner_id
    join public.profiles owner_profile on owner_profile.id = page.owner_id
    where post.visibility = 'public'
      and post.status = 'published'
      and owner_profile.role = 'owner'
      and owner_profile.is_active = true
      and (p_slug is null or page.slug = lower(btrim(p_slug)))
    order by post.published_at desc, post.id desc
    limit greatest(1, least(coalesce(p_limit, 40), 100))
    offset least(greatest(coalesce(p_offset, 0), 0), 10000)
  )
  select
    visible.owner_id,
    visible.owner_slug,
    visible.owner_name,
    visible.owner_bio,
    visible.public_phone,
    visible.public_whatsapp,
    visible.public_email,
    visible.contact_form_enabled,
    visible.post_id,
    visible.caption,
    visible.published_at,
    media.media_type,
    media.public_storage_path,
    media.display_order,
    (
      select count(*)
      from public.owner_moment_post_likes likes
      where likes.owner_id = visible.owner_id and likes.post_id = visible.post_id
    ) as like_count,
    (
      select count(*)
      from public.owner_moment_comments comments
      where comments.owner_id = visible.owner_id and comments.post_id = visible.post_id
    ) as comment_count,
    exists (
      select 1 from public.owner_moment_post_likes likes
      where likes.owner_id = visible.owner_id
        and likes.post_id = visible.post_id
        and likes.shopper_id = (select auth.uid())
    ) as viewer_liked,
    exists (
      select 1 from public.owner_moment_shop_follows follows
      where follows.owner_id = visible.owner_id
        and follows.shopper_id = (select auth.uid())
    ) as viewer_following,
    exists (
      select 1 from public.owner_moment_post_favorites favorites
      where favorites.owner_id = visible.owner_id
        and favorites.post_id = visible.post_id
        and favorites.shopper_id = (select auth.uid())
    ) as viewer_favorited
  from visible_posts visible
  join public.owner_moment_media media
    on media.owner_id = visible.owner_id
   and media.post_id = visible.post_id
   and media.public_storage_path is not null
  order by visible.published_at desc, visible.post_id desc, media.display_order;
$$;

revoke all on function public.get_public_moment_feed(text, integer, integer) from public;
grant execute on function public.get_public_moment_feed(text, integer, integer) to anon, authenticated;

create or replace function public.get_public_moment_comments(p_post_id uuid)
returns table (
  comment_id uuid,
  shopper_name text,
  body text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    moment_comment.id,
    split_part(coalesce(shopper.full_name, 'Fashion fan'), ' ', 1),
    moment_comment.body,
    moment_comment.created_at
  from public.owner_moment_comments moment_comment
  join public.profiles shopper on shopper.id = moment_comment.shopper_id
  where moment_comment.post_id = p_post_id
    and exists (
      select 1
      from public.owner_moment_posts post
      join public.profiles owner_profile on owner_profile.id = post.owner_id
      where post.id = moment_comment.post_id
        and post.owner_id = moment_comment.owner_id
        and post.visibility = 'public'
        and post.status = 'published'
        and owner_profile.role = 'owner'
        and owner_profile.is_active = true
    )
  order by moment_comment.created_at desc
  limit 100;
$$;

revoke all on function public.get_public_moment_comments(uuid) from public;
grant execute on function public.get_public_moment_comments(uuid) to anon, authenticated;

create or replace function public.send_owner_moment_contact_message(
  p_owner_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  message_id uuid;
begin
  if current_user_id is null or not exists (
    select 1 from public.profiles shopper
    where shopper.id = current_user_id
      and shopper.is_active = true
      and shopper.role in ('owner', 'shopper')
  ) then
    raise exception 'Sign in before contacting this shop.';
  end if;

  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'Your message must be between 1 and 2000 characters.';
  end if;

  if not exists (
    select 1
    from public.owner_moment_profiles page
    join public.profiles owner_profile on owner_profile.id = page.owner_id
    where page.owner_id = p_owner_id
      and page.contact_form_enabled = true
      and owner_profile.role = 'owner'
      and owner_profile.is_active = true
  ) then
    raise exception 'This shop is not accepting contact form messages.';
  end if;

  insert into public.owner_moment_contact_messages (owner_id, shopper_id, body)
  values (p_owner_id, current_user_id, btrim(p_body))
  returning id into message_id;

  return message_id;
end;
$$;

revoke all on function public.send_owner_moment_contact_message(uuid, text) from public, anon;
grant execute on function public.send_owner_moment_contact_message(uuid, text) to authenticated;

create or replace function public.get_owner_moment_contact_messages()
returns table (
  message_id uuid,
  shopper_name text,
  shopper_email text,
  body text,
  status text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_shop_owner() then
    raise exception 'Only an active shop owner can view contact messages.';
  end if;

  return query
    select
      message.id,
      shopper.full_name,
      shopper.email,
      message.body,
      message.status,
      message.created_at
    from public.owner_moment_contact_messages message
    join public.profiles shopper on shopper.id = message.shopper_id
    where message.owner_id = (select auth.uid())
    order by message.created_at desc
    limit 100;
end;
$$;

revoke all on function public.get_owner_moment_contact_messages() from public, anon;
grant execute on function public.get_owner_moment_contact_messages() to authenticated;
