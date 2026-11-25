-- Stage 2: clients, objects, client payments, object photos, operation history.
-- docs/PLAN.md v15, sections 6–10. Nothing here deletes data: only object_photos allow DELETE.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

/** Today's business date in Kyiv. */
create or replace function public.kyiv_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Europe/Kyiv')::date;
$$;

/** Business dates: 01.01.2020 … today (Kyiv). */
create or replace function public.check_business_date(d date)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if d is null then
    raise exception 'Вкажіть дату' using errcode = '23514';
  end if;
  if d < date '2020-01-01' or d > public.kyiv_today() then
    raise exception 'Дата має бути не раніше 01.01.2020 і не пізніше сьогодні' using errcode = '23514';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Operation history (filled only by trg_history_log)
-- ---------------------------------------------------------------------------

create table public.operation_history (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id),
  table_name text not null,
  record_id uuid not null,
  action text not null check (action in ('update', 'cancel')),
  old_values jsonb not null,
  new_values jsonb not null,
  source text not null default 'user' check (source in ('user', 'recost')),
  changed_at timestamptz not null default now()
);
create index operation_history_record_idx on public.operation_history (table_name, record_id, changed_at);
create index operation_history_owner_time_idx on public.operation_history (owner_id, changed_at);

/**
 * BEFORE UPDATE on operation tables:
 * - a cancelled record never changes again;
 * - id, owner_id, created_at never change;
 * - cancellation time is set by the server;
 * - every real change is written to operation_history (who: owner; source: user or recost).
 */
create or replace function public.trg_history_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_j jsonb := to_jsonb(old) - 'updated_at';
  new_j jsonb;
begin
  if old.cancelled_at is not null then
    raise exception 'Скасований запис змінити не можна' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Службові поля змінювати не можна' using errcode = '42501';
  end if;
  if new.cancelled_at is not null then
    -- cancellation changes only the cancellation fields
    if (to_jsonb(new) - array['updated_at', 'cancelled_at', 'cancel_reason'])
       is distinct from (old_j - array['cancelled_at', 'cancel_reason']) then
      raise exception 'Під час скасування інші поля змінювати не можна' using errcode = '42501';
    end if;
    new.cancelled_at := now();
  elsif new.cancel_reason is distinct from old.cancel_reason then
    raise exception 'Причину вказують лише під час скасування' using errcode = '42501';
  end if;

  new_j := to_jsonb(new) - 'updated_at';
  if new_j = old_j then
    return new;
  end if;

  insert into public.operation_history (owner_id, table_name, record_id, action, old_values, new_values, source)
  values (
    old.owner_id, tg_table_name, old.id,
    case when new.cancelled_at is not null then 'cancel' else 'update' end,
    old_j, new_j,
    coalesce(nullif(current_setting('app.change_source', true), ''), 'user')
  );
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clients
-- ---------------------------------------------------------------------------

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  phone text not null default '' check (char_length(phone) <= 50),
  phone_extra text not null default '' check (char_length(phone_extra) <= 50),
  address text not null default '' check (char_length(address) <= 300),
  notes text not null default '' check (char_length(notes) <= 4000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index clients_owner_name_idx on public.clients (owner_id, lower(name));
create index clients_owner_phone_idx on public.clients (owner_id, phone) where phone <> '';

-- ---------------------------------------------------------------------------
-- Objects
-- ---------------------------------------------------------------------------

create table public.objects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  client_id uuid not null references public.clients (id),
  address text not null check (char_length(btrim(address)) between 1 and 300),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  work_notes text not null default '' check (char_length(work_notes) <= 4000),
  facade_area_m2 numeric(10, 2) check (facade_area_m2 >= 0),
  price numeric(14, 2) check (price >= 0),
  start_date date,
  status_id uuid references public.object_statuses (id),
  archived_at timestamptz,
  estimate_agreed_at timestamptz,
  completed_at timestamptz,
  final_price numeric(14, 2),
  final_materials_cost numeric(14, 2),
  final_expenses_cost numeric(14, 2),
  final_profit numeric(14, 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint objects_final_together check (
    (completed_at is null and final_price is null and final_materials_cost is null
      and final_expenses_cost is null and final_profit is null)
    or (completed_at is not null and final_price is not null and final_materials_cost is not null
      and final_expenses_cost is not null and final_profit is not null)
  )
);
create index objects_owner_client_idx on public.objects (owner_id, client_id);
create index objects_owner_status_idx on public.objects (owner_id, status_id);

/**
 * objects guard:
 * - client and status must belong to the owner; new links cannot be archived/hidden;
 * - status defaults to the first visible non-final status;
 * - the system «completed» status is set only together with completed_at (complete_object, stage 6);
 * - after completion price, status and final_* never change.
 */
create or replace function public.trg_object_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  st record;
begin
  if tg_op = 'UPDATE' and old.completed_at is not null then
    if new.price is distinct from old.price or new.status_id is distinct from old.status_id
       or new.completed_at is distinct from old.completed_at
       or new.final_price is distinct from old.final_price
       or new.final_materials_cost is distinct from old.final_materials_cost
       or new.final_expenses_cost is distinct from old.final_expenses_cost
       or new.final_profit is distinct from old.final_profit then
      raise exception 'Об''єкт завершено: вартість, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'INSERT' or new.client_id is distinct from old.client_id then
    perform 1 from public.clients c
      where c.id = new.client_id and c.owner_id = new.owner_id and c.archived_at is null;
    if not found then
      raise exception 'Клієнта не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;

  if new.status_id is null then
    select s.id into new.status_id from public.object_statuses s
      where s.owner_id = new.owner_id and not s.is_hidden and not s.is_completed
      order by s.sort, s.name limit 1;
  end if;

  if tg_op = 'INSERT' or new.status_id is distinct from old.status_id then
    select s.* into st from public.object_statuses s
      where s.id = new.status_id and s.owner_id = new.owner_id;
    if not found or st.is_hidden then
      raise exception 'Статус не знайдено або його сховано' using errcode = '23503';
    end if;
    if st.is_completed and (new.completed_at is null or (tg_op = 'UPDATE' and old.completed_at is not null)) then
      raise exception 'Статус «завершено» ставиться лише кнопкою «Завершити об''єкт»'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create trigger objects_guard before insert or update on public.objects
  for each row execute function public.trg_object_guard();

-- ---------------------------------------------------------------------------
-- Client payments (operation: changed in place, cancelled, never deleted)
-- ---------------------------------------------------------------------------

create table public.client_payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  object_id uuid not null references public.objects (id),
  date date not null,
  amount numeric(14, 2) not null check (amount > 0),
  comment text not null default '' check (char_length(comment) <= 500),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index client_payments_owner_object_idx on public.client_payments (owner_id, object_id);
create index client_payments_owner_date_idx on public.client_payments (owner_id, date);

/** Payment checks: own object (archived only if unchanged), business date. Allowed on completed objects. */
create or replace function public.trg_payment_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.cancelled_at is not null then
    raise exception 'Нову оплату не можна створити скасованою' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' or new.object_id is distinct from old.object_id then
    perform 1 from public.objects o
      where o.id = new.object_id and o.owner_id = new.owner_id and o.archived_at is null;
    if not found then
      raise exception 'Об''єкт не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;
  if tg_op = 'INSERT' or new.date is distinct from old.date then
    perform public.check_business_date(new.date);
  end if;
  return new;
end;
$$;

create trigger client_payments_guard before insert or update on public.client_payments
  for each row execute function public.trg_payment_guard();
create trigger client_payments_history before update on public.client_payments
  for each row execute function public.trg_history_log();

-- ---------------------------------------------------------------------------
-- Object photos (the only table besides estimate lines that allows DELETE)
-- Files live in the private bucket «object-photos» at {owner_id}/{object_id}/{uuid}.jpg
-- ---------------------------------------------------------------------------

create table public.object_photos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  object_id uuid not null references public.objects (id) on delete restrict,
  stage text not null check (stage in ('before', 'during', 'after')),
  storage_path text not null unique check (char_length(storage_path) <= 300),
  caption text not null default '' check (char_length(caption) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index object_photos_owner_object_idx on public.object_photos (owner_id, object_id, stage);

/** Photo guard: own object (archived/completed allowed), path inside {owner_id}/{object_id}/. */
create or replace function public.trg_photo_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.object_id is distinct from old.object_id
      or new.storage_path is distinct from old.storage_path) then
    raise exception 'Фото не можна перенести' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    perform 1 from public.objects o where o.id = new.object_id and o.owner_id = new.owner_id;
    if not found then
      raise exception 'Об''єкт не знайдено' using errcode = '23503';
    end if;
    if new.storage_path not like new.owner_id::text || '/' || new.object_id::text || '/%' then
      raise exception 'Неправильний шлях до файлу фото' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger object_photos_guard before insert or update on public.object_photos
  for each row execute function public.trg_photo_guard();

-- ---------------------------------------------------------------------------
-- updated_at + forbid delete (photos excluded on purpose)
-- ---------------------------------------------------------------------------

create trigger clients_updated_at before update on public.clients
  for each row execute function public.trg_set_updated_at();
create trigger objects_updated_at before update on public.objects
  for each row execute function public.trg_set_updated_at();
create trigger client_payments_updated_at before update on public.client_payments
  for each row execute function public.trg_set_updated_at();
create trigger object_photos_updated_at before update on public.object_photos
  for each row execute function public.trg_set_updated_at();

create trigger clients_no_delete before delete on public.clients
  for each row execute function public.trg_forbid_delete();
create trigger objects_no_delete before delete on public.objects
  for each row execute function public.trg_forbid_delete();
create trigger client_payments_no_delete before delete on public.client_payments
  for each row execute function public.trg_forbid_delete();
create trigger operation_history_no_delete before delete on public.operation_history
  for each row execute function public.trg_forbid_delete();

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.clients enable row level security;
alter table public.objects enable row level security;
alter table public.client_payments enable row level security;
alter table public.object_photos enable row level security;
alter table public.operation_history enable row level security;

create policy "owner select" on public.clients for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.clients for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.clients for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.objects for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.objects for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.objects for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.client_payments for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.client_payments for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.client_payments for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.object_photos for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.object_photos for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.object_photos for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "owner delete" on public.object_photos for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "owner select" on public.operation_history for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.clients, public.objects, public.client_payments, public.object_photos,
  public.operation_history from anon, authenticated;

grant select on public.clients to authenticated;
grant insert (name, phone, phone_extra, address, notes) on public.clients to authenticated;
grant update (name, phone, phone_extra, address, notes, archived_at) on public.clients to authenticated;

grant select on public.objects to authenticated;
grant insert (client_id, address, name, work_notes, facade_area_m2, price, start_date, status_id)
  on public.objects to authenticated;
grant update (client_id, address, name, work_notes, facade_area_m2, price, start_date, status_id,
  archived_at, estimate_agreed_at) on public.objects to authenticated;

grant select on public.client_payments to authenticated;
grant insert (object_id, date, amount, comment) on public.client_payments to authenticated;
grant update (object_id, date, amount, comment, cancelled_at, cancel_reason)
  on public.client_payments to authenticated;

grant select, delete on public.object_photos to authenticated;
grant insert (object_id, stage, storage_path, caption) on public.object_photos to authenticated;
grant update (stage, caption) on public.object_photos to authenticated;

grant select on public.operation_history to authenticated;

-- ---------------------------------------------------------------------------
-- Object summary view (payments now; costs and profit are added in stages 3–4, 6)
-- ---------------------------------------------------------------------------

create view public.v_object_summary
with (security_invoker = true)
as
select
  o.id,
  o.owner_id,
  o.client_id,
  c.name as client_name,
  c.phone as client_phone,
  o.address,
  o.name,
  o.price,
  o.status_id,
  s.name as status_name,
  s.is_completed as status_is_completed,
  o.start_date,
  o.archived_at,
  o.completed_at,
  coalesce(p.paid, 0)::numeric(14, 2) as paid,
  case when o.price is null then null else (o.price - coalesce(p.paid, 0))::numeric(14, 2) end as left_to_pay,
  coalesce(p.payments_count, 0) as payments_count,
  o.created_at
from public.objects o
join public.clients c on c.id = o.client_id
left join public.object_statuses s on s.id = o.status_id
left join lateral (
  select sum(cp.amount) as paid, count(*)::int as payments_count
  from public.client_payments cp
  where cp.object_id = o.id and cp.cancelled_at is null
) p on true;

grant select on public.v_object_summary to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private bucket for object photos + owner-only policies (no UPDATE)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('object-photos', 'object-photos', false, 5242880, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "object photos: owner read" on storage.objects for select to authenticated
  using (bucket_id = 'object-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "object photos: owner upload to own object" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'object-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.objects o
      where o.id::text = (storage.foldername(name))[2] and o.owner_id = (select auth.uid())
    )
  );

create policy "object photos: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'object-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

/** Files in the owner's photo folder without a photo record, older than 24 h (for cleanup). */
create or replace function public.list_orphan_photo_files()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select so.name
  from storage.objects so
  where so.bucket_id = 'object-photos'
    and (storage.foldername(so.name))[1] = auth.uid()::text
    and so.created_at < now() - interval '24 hours'
    and not exists (select 1 from public.object_photos p where p.storage_path = so.name)
  order by so.created_at
  limit 200;
$$;

revoke all on function public.list_orphan_photo_files() from public, anon;
grant execute on function public.list_orphan_photo_files() to authenticated;

-- Trigger functions run through their triggers; nobody calls them directly.
revoke all on function public.trg_history_log() from public, anon, authenticated;
revoke all on function public.trg_object_guard() from public, anon, authenticated;
revoke all on function public.trg_payment_guard() from public, anon, authenticated;
revoke all on function public.trg_photo_guard() from public, anon, authenticated;
-- Date helpers: only signed-in users (guards run as the user and call them).
revoke all on function public.kyiv_today() from public, anon;
revoke all on function public.check_business_date(date) from public, anon;
grant execute on function public.kyiv_today() to authenticated;
grant execute on function public.check_business_date(date) to authenticated;
