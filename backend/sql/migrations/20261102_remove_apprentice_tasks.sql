-- Remove apprentice accounts and the task workflow after the legacy migrations.

drop function if exists public.owner_delete_customer(uuid);
drop function if exists public.owner_delete_apprentice(uuid);
drop function if exists public.owner_create_apprentice_task(text, text, uuid, uuid, date, text);
drop function if exists public.owner_create_apprentice_task_with_checklist(text, text, uuid, uuid, date, text, jsonb);
drop function if exists public.update_task_work_status(uuid, text, text);
drop function if exists public.update_task_checklist(uuid, jsonb);
drop function if exists public.review_apprentice_task(uuid, text, text);

drop policy if exists apprentices_read_assigned_orders on public.orders;
drop policy if exists apprentices_read_assigned_customers on public.customers;
drop policy if exists apprentices_read_assigned_customer_notes on public.customer_notes;
drop policy if exists apprentices_read_assigned_measurements on public.measurement_sessions;
drop policy if exists apprentices_read_assigned_measurement_values on public.measurement_values;
drop policy if exists apprentices_read_assigned_order_photos on public.order_photos;
drop function if exists public.can_access_customer(uuid);
drop function if exists public.is_assigned_to_order(uuid);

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

drop policy if exists apprentices_read_assigned_measurement_photos on storage.objects;
drop policy if exists owners_read_shop_profiles on public.profiles;
drop policy if exists owners_manage_all on public.profiles;
create policy owners_read_shop_profiles on public.profiles
for select to authenticated
using (id = (select auth.uid()));

do $$
declare
  table_name text;
begin
  if exists (
    select 1
    from pg_publication
    where pubname = 'supabase_realtime'
      and puballtables = false
  ) then
    foreach table_name in array array['tasks', 'task_updates'] loop
      if exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime drop table public.%I', table_name);
      end if;
    end loop;
  end if;
end;
$$;

delete from public.audit_logs
where entity_type in ('task', 'apprentice')
   or action like 'task.%'
   or action like 'apprentice.%';

drop table if exists public.task_reviews;
drop table if exists public.task_attachments;
drop table if exists public.task_updates;
drop table if exists public.notifications;
drop table if exists public.tasks;
drop table if exists public.apprentice_training_records;
drop table if exists public.apprentice_profiles;

do $$
declare
  apprentice_user_id uuid;
begin
  for apprentice_user_id in
    select id from public.profiles where role = 'apprentice'
  loop
    update public.customers set created_by = null where created_by = apprentice_user_id;
    update public.customer_notes set created_by = null where created_by = apprentice_user_id;
    update public.measurement_sessions set recorded_by = null where recorded_by = apprentice_user_id;
    update public.measurement_presets set updated_by = null where updated_by = apprentice_user_id;
    update public.orders set created_by = null where created_by = apprentice_user_id;
    update public.order_photos set uploaded_by = null where uploaded_by = apprentice_user_id;
    update public.payments set recorded_by = null where recorded_by = apprentice_user_id;
    update public.audit_logs set actor_id = null where actor_id = apprentice_user_id;

    delete from public.profiles where id = apprentice_user_id;
    delete from auth.users where id = apprentice_user_id;
  end loop;
end;
$$;

alter table public.profiles alter column role set default 'owner';
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role = 'owner');

update public.shop_settings
set notifications = notifications - 'dueTasks';
alter table public.shop_settings
  alter column notifications set default
    '{"paymentReceived":true,"deliveryReminders":true,"weeklySummary":false}'::jsonb;

alter table public.owner_account_deletions
  drop column if exists apprentice_user_ids;

create or replace function public.owner_delete_customer(target_customer_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  customer_name text;
  order_ids uuid[];
  measurement_ids uuid[];
  customer_note_ids uuid[];
  payment_ids uuid[];
  related_entity_ids uuid[];
  photo_paths text[];
begin
  if not public.is_active_shop_owner() then
    raise exception 'Only an active shop owner can delete customer records.';
  end if;

  select c.full_name
  into customer_name
  from public.customers c
  where c.id = target_customer_id
    and c.owner_id = auth.uid()
  for update;

  if not found then
    raise exception 'Customer not found in this shop.';
  end if;

  select coalesce(array_agg(o.id), array[]::uuid[])
  into order_ids
  from public.orders o
  where o.owner_id = auth.uid()
    and o.customer_id = target_customer_id;

  select coalesce(array_agg(ms.id), array[]::uuid[])
  into measurement_ids
  from public.measurement_sessions ms
  where ms.owner_id = auth.uid()
    and ms.customer_id = target_customer_id;

  select coalesce(array_agg(cn.id), array[]::uuid[])
  into customer_note_ids
  from public.customer_notes cn
  where cn.owner_id = auth.uid()
    and cn.customer_id = target_customer_id;

  select coalesce(array_agg(p.id), array[]::uuid[])
  into payment_ids
  from public.payments p
  where p.owner_id = auth.uid()
    and p.order_id = any(order_ids);

  related_entity_ids := array[target_customer_id] || order_ids
    || measurement_ids || customer_note_ids || payment_ids;

  select coalesce(array_agg(distinct stored_photos.path), array[]::text[])
  into photo_paths
  from (
    select c.photo_path as path
    from public.customers c
    where c.id = target_customer_id
      and c.owner_id = auth.uid()

    union all

    select unnest(coalesce(ms.garment_photo_paths, array[]::text[])
      || coalesce(ms.style_photo_paths, array[]::text[])) as path
    from public.measurement_sessions ms
    where ms.owner_id = auth.uid()
      and ms.customer_id = target_customer_id

    union all

    select op.storage_path as path
    from public.order_photos op
    where op.owner_id = auth.uid()
      and op.order_id = any(order_ids)
  ) stored_photos
  where stored_photos.path is not null
    and stored_photos.path <> ''
    and stored_photos.path not like '/%'
    and split_part(stored_photos.path, '/', 1) = auth.uid()::text;

  delete from public.audit_logs
  where owner_id = auth.uid()
    and entity_id = any(related_entity_ids);

  update public.measurement_sessions
  set previous_session_id = null
  where owner_id = auth.uid()
    and previous_session_id = any(measurement_ids);

  delete from public.payments
  where owner_id = auth.uid()
    and order_id = any(order_ids);

  delete from public.orders
  where owner_id = auth.uid()
    and id = any(order_ids);

  delete from public.measurement_sessions
  where owner_id = auth.uid()
    and id = any(measurement_ids);

  delete from public.customers
  where owner_id = auth.uid()
    and id = target_customer_id;

  insert into public.audit_logs (
    owner_id, actor_id, action, entity_type, entity_id, details
  )
  values (
    auth.uid(),
    auth.uid(),
    'customer.deleted',
    'customer',
    target_customer_id,
    jsonb_build_object('entity_label', customer_name)
  );

  return photo_paths;
end;
$$;

revoke all on function public.owner_delete_customer(uuid) from public;
revoke execute on function public.owner_delete_customer(uuid) from anon;
grant execute on function public.owner_delete_customer(uuid) to authenticated;

drop function if exists public.prepare_owner_account_deletion(uuid);
drop function if exists public.finalize_owner_account_deletion(uuid);

create function public.prepare_owner_account_deletion(target_owner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_profile public.profiles%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the trusted account-deletion service can prepare this deletion.';
  end if;

  select *
  into owner_profile
  from public.profiles
  where id = target_owner_id
  for update;

  if found then
    if owner_profile.role <> 'owner'
       or owner_profile.is_active is not true
       or owner_profile.owner_id <> target_owner_id then
      raise exception 'The account is not an active shop owner.';
    end if;

    insert into public.owner_account_deletions (owner_user_id)
    values (target_owner_id)
    on conflict (owner_user_id) do nothing;
  elsif not exists (
    select 1
    from public.owner_account_deletions
    where owner_user_id = target_owner_id
  ) then
    raise exception 'No active shop or pending deletion exists for this account.';
  end if;
end;
$$;

create function public.finalize_owner_account_deletion(target_owner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_profile public.profiles%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the trusted account-deletion service can finalize this deletion.';
  end if;
  if not exists (
    select 1
    from public.owner_account_deletions
    where owner_user_id = target_owner_id
  ) then
    raise exception 'No pending account deletion exists for this account.';
  end if;

  select *
  into owner_profile
  from public.profiles
  where id = target_owner_id
  for update;

  if not found then
    return;
  end if;
  if owner_profile.role <> 'owner'
     or owner_profile.is_active is not true
     or owner_profile.owner_id <> target_owner_id then
    raise exception 'The account is not an active shop owner.';
  end if;

  delete from public.audit_logs where owner_id = target_owner_id;
  delete from public.payments where owner_id = target_owner_id;
  delete from public.order_photos where owner_id = target_owner_id;
  delete from public.orders where owner_id = target_owner_id;
  delete from public.measurement_values where owner_id = target_owner_id;
  delete from public.measurement_sessions where owner_id = target_owner_id;
  delete from public.customer_notes where owner_id = target_owner_id;
  delete from public.customers where owner_id = target_owner_id;
  delete from public.measurement_presets where owner_id = target_owner_id;
  delete from public.cloth_gallery_items where owner_id = target_owner_id;
  delete from public.shop_settings where owner_id = target_owner_id;
  delete from public.profiles where id = target_owner_id;
end;
$$;

revoke all on function public.prepare_owner_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.finalize_owner_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_owner_account_deletion(uuid) to service_role;
grant execute on function public.finalize_owner_account_deletion(uuid) to service_role;
