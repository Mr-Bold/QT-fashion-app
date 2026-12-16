alter table public.owner_moment_profiles
  add column if not exists public_location text not null default ''
  check (char_length(public_location) <= 120);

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
  contact_form_enabled boolean,
  public_location text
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
    page.contact_form_enabled,
    page.public_location
  from public.owner_moment_profiles page
  join public.profiles owner_profile on owner_profile.id = page.owner_id
  where page.slug = lower(btrim(p_slug))
    and owner_profile.role = 'owner'
    and owner_profile.is_active = true;
$$;

revoke all on function public.get_public_owner_moment_profile(text) from public;
grant execute on function public.get_public_owner_moment_profile(text) to anon, authenticated;
