alter table public.shop_settings
    alter column shop_name set default 'Fashion Connect';

update public.shop_settings
set shop_name = 'Fashion Connect'
where shop_name = 'QT Fashion app';
