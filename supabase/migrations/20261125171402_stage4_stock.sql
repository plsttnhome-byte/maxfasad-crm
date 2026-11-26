-- Stage 4: stock — items, purchases, usages on objects, weighted-average recost, stock history.
-- docs/PLAN.md v15, sections 3–8, 10. Sales (sale_items) join recost_item in stage 5;
-- the completed-object lock comes in stage 6.

-- ---------------------------------------------------------------------------
-- History: the first costing of a just-written record is not a «change»
-- (recost fills an empty cost; every later cost change is still logged with source 'recost').
-- Everything else in trg_history_log stays exactly as in stage 2.
-- ---------------------------------------------------------------------------

create or replace function public.trg_history_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_j jsonb := to_jsonb(old) - 'updated_at';
  new_j jsonb;
  src text := coalesce(nullif(current_setting('app.change_source', true), ''), 'user');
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

  if src = 'recost' and not exists (
    select 1 from jsonb_each(new_j) n
    where n.value is distinct from old_j -> n.key and (old_j -> n.key) <> 'null'::jsonb
  ) then
    return new;
  end if;

  insert into public.operation_history (owner_id, table_name, record_id, action, old_values, new_values, source)
  values (
    old.owner_id, tg_table_name, old.id,
    case when new.cancelled_at is not null then 'cancel' else 'update' end,
    old_j, new_j, src
  );
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Items (goods and materials). Stock columns are a cache written only by recost_item.
-- ---------------------------------------------------------------------------

create table public.items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  unit_id uuid not null references public.units (id),
  group_name text not null default '' check (char_length(group_name) <= 60),
  min_stock numeric(14, 3) check (min_stock >= 0),
  default_sale_price numeric(14, 2) check (default_sale_price >= 0),
  notes text not null default '' check (char_length(notes) <= 2000),
  archived_at timestamptz,
  stock_qty numeric(14, 3) not null default 0 check (stock_qty >= 0),
  stock_value numeric(14, 2) not null default 0 check (stock_value >= 0),
  avg_cost numeric(14, 4),
  last_purchase_price numeric(14, 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index items_owner_name_active_key
  on public.items (owner_id, lower(btrim(name))) where archived_at is null;
create index items_owner_group_idx on public.items (owner_id, group_name);

-- One shared order of stock records (purchases, usages; sale_items in stage 5).
create sequence public.stock_seq;

-- ---------------------------------------------------------------------------
-- Purchases and usages (operations: written only by functions, cancelled, never deleted)
-- ---------------------------------------------------------------------------

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  date date not null,
  item_id uuid not null references public.items (id),
  qty numeric(14, 3) not null check (qty > 0),
  unit_cost numeric(14, 4) not null check (unit_cost > 0),
  total numeric(14, 2) not null check (total > 0),
  comment text not null default '' check (char_length(comment) <= 500),
  seq bigint not null default nextval('public.stock_seq'),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index purchases_owner_item_idx on public.purchases (owner_id, item_id, date, seq);
create index purchases_owner_date_idx on public.purchases (owner_id, date);

create table public.usages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  date date not null,
  object_id uuid not null references public.objects (id),
  item_id uuid not null references public.items (id),
  qty numeric(14, 3) not null check (qty > 0),
  -- null only between the write and recost_item in the same transaction
  total_cost numeric(14, 2) check (total_cost >= 0),
  comment text not null default '' check (char_length(comment) <= 500),
  seq bigint not null default nextval('public.stock_seq'),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index usages_owner_item_idx on public.usages (owner_id, item_id, date, seq);
create index usages_owner_object_idx on public.usages (owner_id, object_id);
-- «one item = one record» per object (cancelled records do not count)
create unique index usages_object_item_active_key
  on public.usages (object_id, item_id) where cancelled_at is null;

-- ---------------------------------------------------------------------------
-- trg_item_unit_guard: unit belongs to the owner, not hidden for new/changed links,
-- and never changes after the first stock record (cancelled ones included).
-- ---------------------------------------------------------------------------

create or replace function public.trg_item_unit_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id then
    perform 1 from public.units u
      where u.id = new.unit_id and u.owner_id = new.owner_id and not u.is_hidden;
    if not found then
      raise exception 'Одиницю не знайдено або її сховано' using errcode = '23503';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.unit_id is distinct from old.unit_id then
    if exists (select 1 from public.purchases p where p.item_id = old.id)
       or exists (select 1 from public.usages u where u.item_id = old.id) then
      raise exception 'Одиницю не можна змінити: товар уже має закупівлі або використання'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger items_unit_guard before insert or update on public.items
  for each row execute function public.trg_item_unit_guard();

-- ---------------------------------------------------------------------------
-- recost_item: weighted average, full replay of the item's non-cancelled records
-- ordered by business date → receipts first → seq. Internal: no grant to users.
-- ---------------------------------------------------------------------------

create or replace function public.recost_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  it record;
  r record;
  q numeric(14, 3) := 0;
  v numeric(14, 2) := 0;
  cost numeric(14, 2);
  last_avg numeric(14, 4);
  last_price numeric(14, 4);
  unit_name text;
begin
  select * into it from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Товар не знайдено' using errcode = '23503';
  end if;
  select u.name into unit_name from public.units u where u.id = it.unit_id;

  perform set_config('app.change_source', 'recost', true);

  for r in
    select 0 as ord, p.id, p.date, p.seq, p.qty, p.unit_cost, null::numeric as total_cost
      from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select 1, u.id, u.date, u.seq, u.qty, null, u.total_cost
      from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    order by date, ord, seq
  loop
    if r.ord = 0 then
      q := q + r.qty;
      v := v + round(r.qty * r.unit_cost, 2);
      last_price := r.unit_cost;
    else
      if r.qty > q then
        raise exception 'Не вистачає товару «%»: на % було б % %, а списується %',
          it.name, to_char(r.date, 'DD.MM.YYYY'),
          replace(trim_scale(q)::text, '.', ','), unit_name,
          replace(trim_scale(r.qty)::text, '.', ',')
          using errcode = '23514';
      end if;
      cost := case when r.qty = q then v else round(r.qty * v / q, 2) end;
      q := q - r.qty;
      v := v - cost;
      if r.total_cost is distinct from cost then
        update public.usages set total_cost = cost where id = r.id;
      end if;
    end if;
    if q > 0 then
      last_avg := round(v / q, 4);
    end if;
  end loop;

  update public.items set
    stock_qty = q,
    stock_value = v,
    avg_cost = coalesce(last_avg, it.avg_cost),
    last_purchase_price = coalesce(last_price, it.last_purchase_price)
  where id = p_item_id;

  perform set_config('app.change_source', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared checks for the stock functions
-- ---------------------------------------------------------------------------

/** Item of the current owner; for new links it must not be archived. */
create or replace function public.stock_check_item(p_item_id uuid, p_new_link boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform 1 from public.items i
    where i.id = p_item_id and i.owner_id = auth.uid()
      and (not p_new_link or i.archived_at is null);
  if not found then
    raise exception 'Товар не знайдено або він в архіві' using errcode = '23503';
  end if;
end;
$$;

/** qty > 0 with at most 3 decimals. */
create or replace function public.stock_check_qty(p_qty numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'Вкажіть кількість більшу за 0' using errcode = '23514';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Кількість — не більше 3 знаків після коми' using errcode = '23514';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchases: save (create / change in place) and cancel
-- ---------------------------------------------------------------------------

create or replace function public.save_purchase(
  p_id uuid, p_date date, p_item_id uuid, p_qty numeric, p_unit_cost numeric, p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  old_rec public.purchases;
  new_id uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  perform public.check_business_date(p_date);
  perform public.stock_check_qty(p_qty);
  if p_unit_cost is null or p_unit_cost <= 0 then
    raise exception 'Вкажіть ціну більшу за 0' using errcode = '23514';
  end if;
  if p_unit_cost <> round(p_unit_cost, 4) then
    raise exception 'Ціна — не більше 4 знаків після коми' using errcode = '23514';
  end if;

  if p_id is null then
    perform public.stock_check_item(p_item_id, true);
    insert into public.purchases (owner_id, date, item_id, qty, unit_cost, total, comment)
    values (uid, p_date, p_item_id, p_qty, p_unit_cost, round(p_qty * p_unit_cost, 2), coalesce(p_comment, ''))
    returning id into new_id;
    perform public.recost_item(p_item_id);
    return new_id;
  end if;

  select * into old_rec from public.purchases where id = p_id and owner_id = uid for update;
  if not found then
    raise exception 'Закупівлю не знайдено' using errcode = '23503';
  end if;
  perform public.stock_check_item(p_item_id, p_item_id is distinct from old_rec.item_id);

  update public.purchases set
    date = p_date, item_id = p_item_id, qty = p_qty, unit_cost = p_unit_cost,
    total = round(p_qty * p_unit_cost, 2), comment = coalesce(p_comment, '')
  where id = p_id;

  -- two items: lock and recost in id order
  if old_rec.item_id <> p_item_id then
    perform public.recost_item(least(old_rec.item_id, p_item_id));
    perform public.recost_item(greatest(old_rec.item_id, p_item_id));
  else
    perform public.recost_item(p_item_id);
  end if;
  return p_id;
end;
$$;

create or replace function public.cancel_purchase(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec public.purchases;
begin
  select * into rec from public.purchases where id = p_id and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Закупівлю не знайдено' using errcode = '23503';
  end if;
  update public.purchases set cancelled_at = now(), cancel_reason = coalesce(btrim(p_reason), '')
    where id = p_id;
  perform public.recost_item(rec.item_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Usages on objects: save (create / change in place) and cancel
-- ---------------------------------------------------------------------------

create or replace function public.save_usage(
  p_id uuid, p_date date, p_object_id uuid, p_item_id uuid, p_qty numeric, p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  old_rec public.usages;
  new_id uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  perform public.check_business_date(p_date);
  perform public.stock_check_qty(p_qty);

  if p_id is not null then
    select * into old_rec from public.usages where id = p_id and owner_id = uid for update;
    if not found then
      raise exception 'Запис використання не знайдено' using errcode = '23503';
    end if;
  end if;

  -- new or changed object: own, not archived, not completed
  if p_id is null or p_object_id is distinct from old_rec.object_id then
    perform 1 from public.objects o
      where o.id = p_object_id and o.owner_id = uid and o.archived_at is null and o.completed_at is null;
    if not found then
      raise exception 'Матеріали записуються лише на активний об''єкт' using errcode = '23503';
    end if;
  end if;
  perform public.stock_check_item(p_item_id, p_id is null or p_item_id is distinct from old_rec.item_id);

  if exists (
    select 1 from public.usages u
    where u.object_id = p_object_id and u.item_id = p_item_id and u.cancelled_at is null
      and u.id is distinct from p_id
  ) then
    raise exception 'Цей товар уже записано на об''єкт — змініть кількість у наявному записі'
      using errcode = '23505';
  end if;

  if p_id is null then
    insert into public.usages (owner_id, date, object_id, item_id, qty, comment)
    values (uid, p_date, p_object_id, p_item_id, p_qty, coalesce(p_comment, ''))
    returning id into new_id;
    perform public.recost_item(p_item_id);
    return new_id;
  end if;

  update public.usages set
    date = p_date, object_id = p_object_id, item_id = p_item_id, qty = p_qty,
    comment = coalesce(p_comment, '')
  where id = p_id;

  if old_rec.item_id <> p_item_id then
    perform public.recost_item(least(old_rec.item_id, p_item_id));
    perform public.recost_item(greatest(old_rec.item_id, p_item_id));
  else
    perform public.recost_item(p_item_id);
  end if;
  return p_id;
end;
$$;

create or replace function public.cancel_usage(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec public.usages;
begin
  select * into rec from public.usages where id = p_id and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Запис використання не знайдено' using errcode = '23503';
  end if;
  update public.usages set cancelled_at = now(), cancel_reason = coalesce(btrim(p_reason), '')
    where id = p_id;
  perform public.recost_item(rec.item_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers: history, updated_at, forbid delete
-- ---------------------------------------------------------------------------

create trigger purchases_history before update on public.purchases
  for each row execute function public.trg_history_log();
create trigger usages_history before update on public.usages
  for each row execute function public.trg_history_log();

create trigger items_updated_at before update on public.items
  for each row execute function public.trg_set_updated_at();
create trigger purchases_updated_at before update on public.purchases
  for each row execute function public.trg_set_updated_at();
create trigger usages_updated_at before update on public.usages
  for each row execute function public.trg_set_updated_at();

create trigger items_no_delete before delete on public.items
  for each row execute function public.trg_forbid_delete();
create trigger purchases_no_delete before delete on public.purchases
  for each row execute function public.trg_forbid_delete();
create trigger usages_no_delete before delete on public.usages
  for each row execute function public.trg_forbid_delete();

-- ---------------------------------------------------------------------------
-- RLS and grants: items written directly (except stock columns);
-- purchases and usages — read only, written by the functions above.
-- ---------------------------------------------------------------------------

alter table public.items enable row level security;
alter table public.purchases enable row level security;
alter table public.usages enable row level security;

create policy "owner select" on public.items for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.items for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.items for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "owner select" on public.purchases for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner select" on public.usages for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.items, public.purchases, public.usages from anon, authenticated;
revoke all on sequence public.stock_seq from anon, authenticated;

grant select on public.items to authenticated;
grant insert (name, unit_id, group_name, min_stock, default_sale_price, notes)
  on public.items to authenticated;
grant update (name, unit_id, group_name, min_stock, default_sale_price, notes, archived_at)
  on public.items to authenticated;

grant select on public.purchases to authenticated;
grant select on public.usages to authenticated;

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------

/**
 * Stock movement history: purchases (+) and usages (−), cancelled ones included.
 * used_after — for a purchase: the item was already used later (edit warning).
 * Stage 5 adds sale rows.
 */
create view public.v_stock_history
with (security_invoker = true)
as
select
  p.id, p.owner_id, 'purchase'::text as kind, p.date, p.seq, p.item_id,
  i.name as item_name, un.name as unit_name,
  p.qty, p.unit_cost, p.total as amount,
  null::uuid as object_id, null::text as object_address,
  p.comment, p.cancelled_at, p.cancel_reason, p.created_at,
  exists (
    select 1 from public.usages u
    -- same order as recost_item: on the same date receipts come first
    where u.item_id = p.item_id and u.cancelled_at is null and u.date >= p.date
  ) as used_after
from public.purchases p
join public.items i on i.id = p.item_id
join public.units un on un.id = i.unit_id
union all
select
  u.id, u.owner_id, 'usage', u.date, u.seq, u.item_id,
  i.name, un.name,
  u.qty, case when u.qty > 0 then round(u.total_cost / u.qty, 4) end, u.total_cost,
  u.object_id, o.address,
  u.comment, u.cancelled_at, u.cancel_reason, u.created_at,
  false
from public.usages u
join public.items i on i.id = u.item_id
join public.units un on un.id = i.unit_id
join public.objects o on o.id = u.object_id;

grant select on public.v_stock_history to authenticated;

/** Object summary: existing columns unchanged; materials now part of cost_total; materials_total appended. */
create or replace view public.v_object_summary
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
  o.created_at,
  coalesce(e.expenses_total, 0)::numeric(14, 2) as expenses_total,
  (coalesce(m.materials_total, 0) + coalesce(e.expenses_total, 0))::numeric(14, 2) as cost_total,
  case when o.price is null then null
       else (o.price - coalesce(m.materials_total, 0) - coalesce(e.expenses_total, 0))::numeric(14, 2)
  end as expected_profit,
  coalesce(m.materials_total, 0)::numeric(14, 2) as materials_total
from public.objects o
join public.clients c on c.id = o.client_id
left join public.object_statuses s on s.id = o.status_id
left join lateral (
  select sum(cp.amount) as paid, count(*)::int as payments_count
  from public.client_payments cp
  where cp.object_id = o.id and cp.cancelled_at is null
) p on true
left join lateral (
  select sum(ex.amount) as expenses_total
  from public.expenses ex
  where ex.object_id = o.id and ex.cancelled_at is null
) e on true
left join lateral (
  select sum(us.total_cost) as materials_total
  from public.usages us
  where us.object_id = o.id and us.cancelled_at is null
) m on true;

grant select on public.v_object_summary to authenticated;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all on function public.trg_item_unit_guard() from public, anon, authenticated;
revoke all on function public.recost_item(uuid) from public, anon, authenticated;
revoke all on function public.stock_check_item(uuid, boolean) from public, anon, authenticated;
revoke all on function public.stock_check_qty(numeric) from public, anon, authenticated;

revoke all on function public.save_purchase(uuid, date, uuid, numeric, numeric, text) from public, anon;
revoke all on function public.cancel_purchase(uuid, text) from public, anon;
revoke all on function public.save_usage(uuid, date, uuid, uuid, numeric, text) from public, anon;
revoke all on function public.cancel_usage(uuid, text) from public, anon;
grant execute on function public.save_purchase(uuid, date, uuid, numeric, numeric, text) to authenticated;
grant execute on function public.cancel_purchase(uuid, text) to authenticated;
grant execute on function public.save_usage(uuid, date, uuid, uuid, numeric, text) to authenticated;
grant execute on function public.cancel_usage(uuid, text) to authenticated;
