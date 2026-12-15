-- Run after the database schema, feature migrations, and multi-shop migration.
-- All management data is private by default; active owners can manage shop records.

create or replace function public.is_active_shop_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role = 'owner'
      and p.is_active = true
  );
$$;

revoke all on function public.is_active_shop_owner() from public;
grant execute on function public.is_active_shop_owner() to authenticated;

create or replace function public.current_shop_owner_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.profiles p
  where p.id = (select auth.uid())
    and p.role = 'owner'
    and p.is_active = true;
$$;

revoke all on function public.current_shop_owner_id() from public;
grant execute on function public.current_shop_owner_id() to authenticated;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, owner_id, full_name, email, phone, role, is_active)
  values (
    new.id,
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, 'Owner'), '@', 1)),
    new.email,
    new.phone,
    'owner',
    true
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- All remaining workspace tables are owner-only.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'shop_settings',
    'customers',
    'customer_notes',
    'measurement_sessions',
    'measurement_values',
    'measurement_presets',
    'orders',
    'order_photos',
    'payments',
    'audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists owners_manage_all on public.%I', table_name);
    execute format(
      'create policy owners_manage_all on public.%I for all to authenticated using (owner_id = (select auth.uid()) and (select public.is_active_shop_owner())) with check (owner_id = (select auth.uid()) and (select public.is_active_shop_owner()))',
      table_name
    );
  end loop;
end;
$$;

drop policy if exists authenticated_read_measurement_presets on public.measurement_presets;
create policy authenticated_read_measurement_presets on public.measurement_presets
for select to authenticated
using (owner_id = (select auth.uid()) and (select public.is_active_shop_owner()));

alter table public.profiles enable row level security;
drop policy if exists users_read_own_profile on public.profiles;
create policy users_read_own_profile on public.profiles
for select to authenticated
using (id = (select auth.uid()));
drop policy if exists owners_manage_all on public.profiles;
drop policy if exists owners_read_shop_profiles on public.profiles;
create policy owners_read_shop_profiles on public.profiles
for select to authenticated
using (id = (select auth.uid()));

insert into storage.buckets (id, name, public)
values ('customer-photos', 'customer-photos', false)
on conflict (id) do update set public = false;

drop policy if exists apprentices_read_assigned_measurement_photos on storage.objects;
drop policy if exists owners_manage_customer_photos on storage.objects;
create policy owners_manage_customer_photos on storage.objects
for all to authenticated
using (
  bucket_id = 'customer-photos'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'customer-photos'
  and (select public.is_active_shop_owner())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
