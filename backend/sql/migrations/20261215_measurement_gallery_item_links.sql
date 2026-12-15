alter table public.measurement_sessions
    add column if not exists garment_gallery_item_ids text[] not null default '{}',
    add column if not exists style_gallery_item_ids text[] not null default '{}';
