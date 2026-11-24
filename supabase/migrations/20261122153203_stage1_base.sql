-- Stage 1: settings dictionaries, common guards, starter data.

-- ---------------------------------------------------------------------------
-- Common trigger functions
-- ---------------------------------------------------------------------------

create or replace function public.trg_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.trg_forbid_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Видалення заборонене: запис можна лише сховати або архівувати'
    using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.app_settings (
  owner_id uuid primary key default auth.uid() references auth.users (id),
  company_name text not null default '' check (char_length(company_name) <= 200),
  phone text not null default '' check (char_length(phone) <= 50),
  logo_path text check (char_length(logo_path) <= 500),
  starter_data_created_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  name text not null check (char_length(btrim(name)) between 1 and 30),
  sort integer not null default 0,
  is_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index units_owner_name_key on public.units (owner_id, lower(btrim(name)));

create table public.object_statuses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  name text not null check (char_length(btrim(name)) between 1 and 50),
  sort integer not null default 0,
  is_hidden boolean not null default false,
  is_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint object_statuses_completed_visible check (not (is_completed and is_hidden))
);
create unique index object_statuses_owner_name_key
  on public.object_statuses (owner_id, lower(btrim(name)));
create unique index object_statuses_one_completed
  on public.object_statuses (owner_id) where is_completed;

create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  sort integer not null default 0,
  requires_title boolean not null default false,
  is_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index expense_categories_owner_name_key
  on public.expense_categories (owner_id, lower(btrim(name)));

-- ---------------------------------------------------------------------------
-- System status guard: the single "completed" status is created only by
-- ensure_starter_data(), can be renamed and reordered, but never hidden or
-- turned into an ordinary status.
-- ---------------------------------------------------------------------------

create or replace function public.trg_status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.is_completed and current_user in ('authenticated', 'anon') then
      raise exception 'Системний статус створюється автоматично' using errcode = '42501';
    end if;
  elsif new.is_completed is distinct from old.is_completed then
    raise exception 'Системний статус «завершено» змінити не можна' using errcode = '42501';
  end if;
  if new.is_completed and new.is_hidden then
    raise exception 'Статус «завершено» не можна сховати' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger object_statuses_guard
  before insert or update on public.object_statuses
  for each row execute function public.trg_status_guard();

-- ---------------------------------------------------------------------------
-- updated_at + forbid delete on every table
-- ---------------------------------------------------------------------------

create trigger app_settings_updated_at before update on public.app_settings
  for each row execute function public.trg_set_updated_at();
create trigger units_updated_at before update on public.units
  for each row execute function public.trg_set_updated_at();
create trigger object_statuses_updated_at before update on public.object_statuses
  for each row execute function public.trg_set_updated_at();
create trigger expense_categories_updated_at before update on public.expense_categories
  for each row execute function public.trg_set_updated_at();

create trigger app_settings_no_delete before delete on public.app_settings
  for each row execute function public.trg_forbid_delete();
create trigger units_no_delete before delete on public.units
  for each row execute function public.trg_forbid_delete();
create trigger object_statuses_no_delete before delete on public.object_statuses
  for each row execute function public.trg_forbid_delete();
create trigger expense_categories_no_delete before delete on public.expense_categories
  for each row execute function public.trg_forbid_delete();

-- ---------------------------------------------------------------------------
-- Row level security: owner reads and writes own rows; no DELETE policy.
-- ---------------------------------------------------------------------------

alter table public.app_settings enable row level security;
alter table public.units enable row level security;
alter table public.object_statuses enable row level security;
alter table public.expense_categories enable row level security;

create policy "owner select" on public.app_settings
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner update" on public.app_settings
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.units
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner insert" on public.units
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owner update" on public.units
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.object_statuses
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner insert" on public.object_statuses
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owner update" on public.object_statuses
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.expense_categories
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner insert" on public.expense_categories
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owner update" on public.expense_categories
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

revoke all on public.app_settings, public.units, public.object_statuses,
  public.expense_categories from anon;
revoke delete, truncate on public.app_settings, public.units, public.object_statuses,
  public.expense_categories from authenticated;
-- app_settings row is created only by ensure_starter_data()
revoke insert on public.app_settings from authenticated;
-- system columns are not writable from the client
revoke update on public.app_settings from authenticated;
grant update (company_name, phone, logo_path) on public.app_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Starter data: created once per owner, guarded by starter_data_created_at.
-- ---------------------------------------------------------------------------

create or replace function public.ensure_starter_data()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  created timestamptz;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;

  insert into public.app_settings (owner_id) values (uid) on conflict (owner_id) do nothing;

  select starter_data_created_at into created
    from public.app_settings where owner_id = uid for update;
  if created is not null then
    return false;
  end if;

  insert into public.units (owner_id, name, sort) values
    (uid, 'шт', 1), (uid, 'м²', 2), (uid, 'м', 3), (uid, 'м³', 4), (uid, 'кг', 5),
    (uid, 'л', 6), (uid, 'відро', 7), (uid, 'мішок', 8), (uid, 'рулон', 9),
    (uid, 'упаковка', 10);

  insert into public.object_statuses (owner_id, name, sort, is_completed) values
    (uid, 'Новий', 1, false), (uid, 'Замір', 2, false), (uid, 'Кошторис', 3, false),
    (uid, 'В роботі', 4, false), (uid, 'Завершено', 5, true);

  insert into public.expense_categories (owner_id, name, sort, requires_title) values
    (uid, 'Робота', 1, false),
    (uid, 'Транспорт / паливо', 2, false),
    (uid, 'Оренда', 3, false),
    (uid, 'Інструменти та дрібні матеріали', 4, true),
    (uid, 'Інші витрати', 5, false),
    (uid, 'Реклама', 6, false),
    (uid, 'Сайт і онлайн-сервіси', 7, false),
    (uid, 'Комісії за залучення клієнтів', 8, false),
    (uid, 'Підрядники', 9, false);

  update public.app_settings set starter_data_created_at = now() where owner_id = uid;
  return true;
end;
$$;

revoke all on function public.ensure_starter_data() from public, anon;
grant execute on function public.ensure_starter_data() to authenticated;
