-- Stock: delete an item without history, archive only at zero stock, stock adjustments.
-- Agreed with the owner on 04.12.2026 (changes docs/PLAN.md: «уточнення залишку» comes back
-- as a full operation «Коригування залишку» with reason, history and cancellation).
--
-- 1. delete_item(): an item with no record at all (purchases, usages, sale lines, estimate lines,
--    adjustments — cancelled ones included) may be deleted for good; DELETE stays forbidden
--    for everything else.
-- 2. Archive guard: an archived item never has stock. Archiving with stock is rejected, and so is any
--    later change (cancel / edit of an old record) that would give stock back to an archived item.
--    Restoring with an active namesake gets a clear message.
-- 3. stock_adjustments: reasons damaged / lost (write-off) and count (counted quantity → ±difference).
--    Write-off and surplus are valued at the running average cost (average does not change);
--    surplus with no average → last purchase price → a unit cost entered by the owner.
--    No money; a write-off is a loss of its month («Списання складу»); a surplus is never income.
--    Date not earlier than the item's last operation, so old usages / sales keep their cost.
--    Later changes of OLDER purchases re-value adjustments in their own month, like sales.

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  date date not null,
  item_id uuid not null references public.items (id),
  reason text not null check (reason in ('damaged', 'lost', 'count')),
  -- signed: + surplus, − write-off
  qty numeric(14, 3) not null check (qty <> 0),
  -- count: the quantity the owner counted; null for damaged / lost
  counted_qty numeric(14, 3) check (counted_qty >= 0),
  -- surplus only: unit cost used when the item has no average cost yet (last purchase price or entered)
  fallback_unit_cost numeric(14, 4) check (fallback_unit_cost > 0),
  -- absolute value at cost; null only between the write and recost_item in the same transaction
  total_cost numeric(14, 2) check (total_cost >= 0),
  comment text not null default '' check (char_length(comment) <= 500),
  seq bigint not null default nextval('public.stock_seq'),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stock_adjustments_reason_sign check (reason = 'count' or qty < 0),
  constraint stock_adjustments_counted check ((reason = 'count') = (counted_qty is not null))
);
create index stock_adjustments_owner_item_idx on public.stock_adjustments (owner_id, item_id, date, seq);
create index stock_adjustments_owner_date_idx on public.stock_adjustments (owner_id, date);

create trigger stock_adjustments_history before update on public.stock_adjustments
  for each row execute function public.trg_history_log();
create trigger stock_adjustments_updated_at before update on public.stock_adjustments
  for each row execute function public.trg_set_updated_at();
create trigger stock_adjustments_no_delete before delete on public.stock_adjustments
  for each row execute function public.trg_forbid_delete();

alter table public.stock_adjustments enable row level security;
create policy "owner select" on public.stock_adjustments for select to authenticated
  using (owner_id = (select auth.uid()));
revoke all on public.stock_adjustments from anon, authenticated;
grant select on public.stock_adjustments to authenticated;

-- ---------------------------------------------------------------------------
-- recost_item: + adjustments. Surplus is a receipt (ord 0) at the running average (else its fallback);
-- write-off is an outflow (ord 1) like a usage. Adjustments never touch last_purchase_price.
-- Everything else exactly as in stage 5.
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
  v_cost numeric(14, 2);
  uc numeric(14, 4);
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
    select 0 as ord, 'purchase'::text as kind, p.id, p.date, p.seq, p.qty, p.unit_cost,
           null::numeric as old_cost
      from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select 0, 'surplus', a.id, a.date, a.seq, a.qty, a.fallback_unit_cost, a.total_cost
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.qty > 0
    union all
    select 1, 'usage', u.id, u.date, u.seq, u.qty, null, u.total_cost
      from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select 1, 'sale', si.id, s.date, si.seq, si.qty, null, si.cost
      from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    union all
    select 1, 'writeoff', a.id, a.date, a.seq, -a.qty, null, a.total_cost
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.qty < 0
    order by date, ord, seq
  loop
    if r.kind = 'purchase' then
      q := q + r.qty;
      v := v + round(r.qty * r.unit_cost, 2);
      last_price := r.unit_cost;
    elsif r.kind = 'surplus' then
      uc := coalesce(last_avg, r.unit_cost);
      if uc is null then
        raise exception 'Вкажіть вартість одиниці для надлишку «%»', it.name using errcode = '23514';
      end if;
      v_cost := round(r.qty * uc, 2);
      q := q + r.qty;
      v := v + v_cost;
      if r.old_cost is distinct from v_cost then
        update public.stock_adjustments set total_cost = v_cost where id = r.id;
      end if;
    else
      if r.qty > q then
        raise exception 'Не вистачає товару «%»: на % було б % %, а списується %',
          it.name, to_char(r.date, 'DD.MM.YYYY'),
          replace(trim_scale(q)::text, '.', ','), unit_name,
          replace(trim_scale(r.qty)::text, '.', ',')
          using errcode = '23514';
      end if;
      v_cost := case when r.qty = q then v else round(r.qty * v / q, 2) end;
      q := q - r.qty;
      v := v - v_cost;
      if r.old_cost is distinct from v_cost then
        if r.kind = 'usage' then
          update public.usages set total_cost = v_cost where id = r.id;
        elsif r.kind = 'sale' then
          update public.sale_items set cost = v_cost where id = r.id;
        else
          update public.stock_adjustments set total_cost = v_cost where id = r.id;
        end if;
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
-- Adjustments: save (create only) and cancel (reason required)
-- p_reason damaged / lost: p_qty = how much to write off (> 0);
-- p_reason count: p_qty = the counted quantity (≥ 0), the difference is computed here.
-- p_unit_cost — only for a surplus of an item without average cost and without purchases.
-- ---------------------------------------------------------------------------

create or replace function public.save_stock_adjustment(
  p_item_id uuid, p_date date, p_reason text, p_qty numeric, p_unit_cost numeric, p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  it public.items;
  last_date date;
  delta numeric(14, 3);
  fallback numeric(14, 4);
  new_id uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('damaged', 'lost', 'count') then
    raise exception 'Виберіть причину' using errcode = '23514';
  end if;
  perform public.check_business_date(p_date);
  perform public.stock_check_item(p_item_id, true);
  select * into it from public.items where id = p_item_id for update;

  -- not earlier than the item's last operation: old usages and sales keep their cost
  select max(d) into last_date from (
    select p.date as d from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select u.date from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select s.date from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    union all
    select a.date from public.stock_adjustments a where a.item_id = p_item_id and a.cancelled_at is null
  ) x;
  if last_date is not null and p_date < last_date then
    raise exception 'Дата коригування — не раніше %, дати останньої операції товару',
      to_char(last_date, 'DD.MM.YYYY') using errcode = '23514';
  end if;

  if p_reason = 'count' then
    if p_qty is null or p_qty < 0 then
      raise exception 'Вкажіть фактичну кількість (0 або більше)' using errcode = '23514';
    end if;
    if p_qty <> round(p_qty, 3) then
      raise exception 'Кількість — не більше 3 знаків після коми' using errcode = '23514';
    end if;
    -- the date is not before the last operation, so the stock at that date is the current stock
    delta := p_qty - it.stock_qty;
    if delta = 0 then
      raise exception 'Фактична кількість збігається із залишком у CRM — коригувати нічого'
        using errcode = '23514';
    end if;
  else
    perform public.stock_check_qty(p_qty);
    delta := -p_qty;
  end if;

  if delta > 0 and it.avg_cost is null then
    fallback := coalesce(it.last_purchase_price, p_unit_cost);
    if fallback is null or fallback <= 0 then
      raise exception 'Вкажіть вартість одиниці для надлишку' using errcode = '23514';
    end if;
    if fallback <> round(fallback, 4) then
      raise exception 'Вартість одиниці — не більше 4 знаків після коми' using errcode = '23514';
    end if;
  end if;

  insert into public.stock_adjustments
    (owner_id, date, item_id, reason, qty, counted_qty, fallback_unit_cost, comment)
  values (
    uid, p_date, p_item_id, p_reason, delta,
    case when p_reason = 'count' then p_qty end,
    fallback, coalesce(btrim(p_comment), '')
  )
  returning id into new_id;
  perform public.recost_item(p_item_id);
  return new_id;
end;
$$;

create or replace function public.cancel_stock_adjustment(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec public.stock_adjustments;
begin
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Вкажіть причину скасування' using errcode = '23514';
  end if;
  select * into rec from public.stock_adjustments where id = p_id and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Коригування не знайдено' using errcode = '23503';
  end if;
  update public.stock_adjustments set cancelled_at = now(), cancel_reason = btrim(p_reason)
    where id = p_id;
  perform public.recost_item(rec.item_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Items: archive only at zero stock (and never get stock back while archived);
-- restore with an active namesake → clear message; unit fixed after any stock record.
-- ---------------------------------------------------------------------------

create or replace function public.trg_item_archive_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  unit_name text;
begin
  if new.archived_at is not null and new.stock_qty <> 0 then
    select u.name into unit_name from public.units u where u.id = new.unit_id;
    if old.archived_at is null then
      raise exception 'Не можна перенести в архів: на складі ще % %. Спершу використайте, продайте або спишіть залишок',
        replace(trim_scale(new.stock_qty)::text, '.', ','), unit_name using errcode = '23514';
    end if;
    raise exception 'Товар «%» в архіві — спершу поверніть його з архіву', new.name
      using errcode = '23514';
  end if;
  if new.archived_at is null and old.archived_at is not null and exists (
    select 1 from public.items i
    where i.owner_id = new.owner_id and i.id <> new.id and i.archived_at is null
      and lower(btrim(i.name)) = lower(btrim(new.name))
  ) then
    raise exception 'Вже є активний товар «%». Перейменуйте один із товарів, щоб повернути цей з архіву',
      btrim(new.name) using errcode = '23505';
  end if;
  return new;
end;
$$;

create trigger items_archive_guard before update on public.items
  for each row execute function public.trg_item_archive_guard();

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
       or exists (select 1 from public.usages u where u.item_id = old.id)
       or exists (select 1 from public.sale_items si where si.item_id = old.id)
       or exists (select 1 from public.stock_adjustments a where a.item_id = old.id) then
      raise exception 'Одиницю не можна змінити: товар уже має закупівлі, використання, продажі або коригування'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_item: only an item with no record at all (cancelled ones and estimate lines included).
-- The general DELETE ban on items stays; this function lifts it for one row of its own transaction.
-- ---------------------------------------------------------------------------

create or replace function public.trg_item_no_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.item_delete', true), '') = old.id::text then
    return old;
  end if;
  raise exception 'Видалення заборонене: запис можна лише сховати або архівувати'
    using errcode = '42501';
end;
$$;

drop trigger items_no_delete on public.items;
create trigger items_no_delete before delete on public.items
  for each row execute function public.trg_item_no_delete();

create or replace function public.delete_item(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.items where id = p_id and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Товар не знайдено' using errcode = '23503';
  end if;
  if exists (select 1 from public.purchases where item_id = p_id)
     or exists (select 1 from public.usages where item_id = p_id)
     or exists (select 1 from public.sale_items where item_id = p_id)
     or exists (select 1 from public.estimate_lines where item_id = p_id)
     or exists (select 1 from public.stock_adjustments where item_id = p_id) then
    raise exception 'Товар має історію операцій — його можна лише перенести в архів'
      using errcode = '42501';
  end if;
  perform set_config('app.item_delete', p_id::text, true);
  delete from public.items where id = p_id;
  perform set_config('app.item_delete', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- v_stock_history: + adjustments (kind 'adjustment'). Existing columns unchanged;
-- reason (adjustment reason) and is_inflow (adjustment adds stock) appended.
-- For adjustments qty is the absolute quantity, amount — the value at cost.
-- ---------------------------------------------------------------------------

create or replace view public.v_stock_history
with (security_invoker = true)
as
select
  p.id, p.owner_id, 'purchase'::text as kind, p.date, p.seq, p.item_id,
  i.name as item_name, un.name as unit_name,
  p.qty, p.unit_cost, p.total as amount,
  null::uuid as object_id, null::text as object_address,
  p.comment, p.cancelled_at, p.cancel_reason, p.created_at,
  (
    exists (
      select 1 from public.usages u
      where u.item_id = p.item_id and u.cancelled_at is null and u.date >= p.date
    )
    or exists (
      select 1 from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p.item_id and si.cancelled_at is null and s.cancelled_at is null
        and s.date >= p.date
    )
  ) as used_after,
  null::uuid as sale_id,
  null::text as buyer,
  null::text as reason,
  true as is_inflow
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
  false,
  null::uuid,
  null::text,
  null::text,
  false
from public.usages u
join public.items i on i.id = u.item_id
join public.units un on un.id = i.unit_id
join public.objects o on o.id = u.object_id
union all
select
  si.id, si.owner_id, 'sale', s.date, si.seq, si.item_id,
  i.name, un.name,
  si.qty, case when si.qty > 0 then round(si.cost / si.qty, 4) end, si.cost,
  null::uuid, null::text,
  s.comment, coalesce(si.cancelled_at, s.cancelled_at),
  case when si.cancelled_at is not null then si.cancel_reason else s.cancel_reason end,
  si.created_at,
  false,
  s.id,
  coalesce(c.name, nullif(s.buyer_name, '')),
  null::text,
  false
from public.sale_items si
join public.sales s on s.id = si.sale_id
join public.items i on i.id = si.item_id
join public.units un on un.id = i.unit_id
left join public.clients c on c.id = s.client_id
union all
select
  a.id, a.owner_id, 'adjustment', a.date, a.seq, a.item_id,
  i.name, un.name,
  abs(a.qty)::numeric(14, 3), round(a.total_cost / abs(a.qty), 4), a.total_cost,
  null::uuid, null::text,
  a.comment, a.cancelled_at, a.cancel_reason, a.created_at,
  false,
  null::uuid,
  null::text,
  a.reason,
  a.qty > 0
from public.stock_adjustments a
join public.items i on i.id = a.item_id
join public.units un on un.id = i.unit_id;

-- ---------------------------------------------------------------------------
-- v_operations: + adjustments (kind 'adjustment'): no money; stock_adjust (appended, signed value:
-- + surplus, − write-off; 0 in every other row); profit = −value for a write-off («Списання складу»),
-- 0 for a surplus (never income). Every other row exactly as before.
-- ---------------------------------------------------------------------------

create or replace view public.v_operations
with (security_invoker = true)
as
-- payments from clients (money in)
select
  'payment'::text as kind,
  p.id,
  p.date,
  p.created_at as happened_at,
  p.cancelled_at,
  p.cancel_reason,
  p.object_id,
  o.address as object_address,
  c.name as party_name,
  null::uuid as category_id,
  null::text as category_name,
  null::text as category_key,
  null::uuid as item_id,
  null::text as item_name,
  null::numeric(14, 3) as qty,
  ''::text as title,
  p.comment,
  p.amount as money_in,
  0::numeric(14, 2) as money_out,
  0::numeric(14, 2) as stock_in,
  0::numeric(14, 2) as stock_out_objects,
  0::numeric(14, 2) as stock_out_sales,
  0::numeric(14, 2) as profit,
  0::numeric(14, 2) as revenue,
  null::text as source_table,
  null::uuid as source_id,
  null::numeric(14, 2) as old_value,
  null::numeric(14, 2) as new_value,
  0::numeric(14, 2) as stock_adjust
from public.client_payments p
join public.objects o on o.id = p.object_id
left join public.clients c on c.id = o.client_id

union all
-- sales (money in; stock out at cost; profit = received − cost)
select
  'sale', s.id, s.date, s.created_at, s.cancelled_at, s.cancel_reason,
  null, null,
  coalesce(c.name, nullif(s.buyer_name, '')),  -- null = retail (the UI names it)
  null, null, null,
  null, si.items_text, null,
  '', s.comment,
  s.amount_received, 0, 0, 0,
  coalesce(si.cost, 0),
  s.amount_received - coalesce(si.cost, 0),
  s.amount_received,
  null, null, null, null,
  0
from public.sales s
left join public.clients c on c.id = s.client_id
left join lateral (
  select sum(x.cost) as cost,
         string_agg(i.name || ' × ' || trim(to_char(x.qty, 'FM999999999990.###')), '; ' order by x.seq)
           as items_text
  from public.sale_items x
  join public.items i on i.id = x.item_id
  where x.sale_id = s.id and x.cancelled_at is null
) si on true

union all
-- purchases (money out; stock in; never profit)
select
  'purchase', pu.id, pu.date, pu.created_at, pu.cancelled_at, pu.cancel_reason,
  null, null, null,
  null, null, null,
  pu.item_id, i.name, pu.qty,
  '', pu.comment,
  0, pu.total, pu.total, 0, 0,
  0, 0,
  null, null, null, null,
  0
from public.purchases pu
join public.items i on i.id = pu.item_id

union all
-- expenses (money out; profit only without object)
select
  'expense', e.id, e.date, e.created_at, e.cancelled_at, e.cancel_reason,
  e.object_id, o.address, null,
  e.category_id,
  coalesce(ec.name, e.category_name),
  coalesce(e.category_id::text, 'once:' || lower(regexp_replace(btrim(e.category_name), '\s+', ' ', 'g'))),
  null, null, null,
  e.title, e.comment,
  0, e.amount, 0, 0, 0,
  case when e.object_id is null then -e.amount else 0 end,
  0,
  null, null, null, null,
  0
from public.expenses e
left join public.objects o on o.id = e.object_id
left join public.expense_categories ec on ec.id = e.category_id

union all
-- usages (stock out to an object at cost; no money; profit only via completion / corrections)
select
  'usage', u.id, u.date, u.created_at, u.cancelled_at, u.cancel_reason,
  u.object_id, o.address, null,
  null, null, null,
  u.item_id, i.name, u.qty,
  '', u.comment,
  0, 0, 0, coalesce(u.total_cost, 0), 0,
  0, 0,
  null, null, null, null,
  0
from public.usages u
join public.objects o on o.id = u.object_id
join public.items i on i.id = u.item_id

union all
-- completion of an object (profit = final_profit, month of completion; revenue = final_price)
select
  'completion', o.id, (o.completed_at at time zone 'Europe/Kyiv')::date, o.completed_at, null, '',
  o.id, o.address, c.name,
  null, null, null,
  null, null, null,
  '', '',
  0, 0, 0, 0, 0,
  o.final_profit, o.final_price,
  null, null, null, null,
  0
from public.objects o
left join public.clients c on c.id = o.client_id
where o.completed_at is not null

union all
-- corrections of completed objects (stage 6): every change after completed_at of an expense amount or
-- a usage cost (recost rows included), and every cancellation; old − new, cancel: new = 0;
-- Kyiv date of the change. A history row where the field did not change is skipped, so a qty change
-- counts once — through its recost row.
select
  'correction', h.id, (h.changed_at at time zone 'Europe/Kyiv')::date, h.changed_at, null, '',
  o.id, o.address, null,
  e.category_id,
  coalesce(ec.name, e.category_name),
  null,
  u.item_id, i.name, null,
  h.source, '',  -- title of a correction = its source: user / recost
  0, 0, 0, 0, 0,
  coalesce((h.old_values ->> f.col)::numeric, 0)
    - case when h.action = 'cancel' then 0 else coalesce((h.new_values ->> f.col)::numeric, 0) end,
  0,
  h.table_name, h.record_id,
  (h.old_values ->> f.col)::numeric(14, 2),
  case when h.action = 'cancel' then null else (h.new_values ->> f.col)::numeric(14, 2) end,
  0
from public.operation_history h
cross join lateral (
  select case h.table_name when 'expenses' then 'amount' else 'total_cost' end as col
) f
join public.objects o on o.id = (h.old_values ->> 'object_id')::uuid
left join public.expenses e on h.table_name = 'expenses' and e.id = h.record_id
left join public.expense_categories ec on ec.id = e.category_id
left join public.usages u on h.table_name = 'usages' and u.id = h.record_id
left join public.items i on i.id = u.item_id
where h.table_name in ('expenses', 'usages')
  and o.completed_at is not null
  and h.changed_at > o.completed_at
  and (h.action = 'cancel' or (h.old_values -> f.col) is distinct from (h.new_values -> f.col))

union all
-- price corrections of completed objects: profit = new − old, Kyiv date of the change; revenue 0.
select
  'correction', h.id, (h.changed_at at time zone 'Europe/Kyiv')::date, h.changed_at, null, '',
  o.id, o.address, null,
  null, null, null,
  null, null, null,
  h.source, '',
  0, 0, 0, 0, 0,
  (h.new_values ->> 'price')::numeric - (h.old_values ->> 'price')::numeric,
  0,
  h.table_name, h.record_id,
  (h.old_values ->> 'price')::numeric(14, 2),
  (h.new_values ->> 'price')::numeric(14, 2),
  0
from public.operation_history h
join public.objects o on o.id = h.record_id
where h.table_name = 'objects'
  and o.completed_at is not null
  and h.changed_at > o.completed_at
  and (h.old_values -> 'price') is distinct from (h.new_values -> 'price')

union all
-- stock adjustments (this migration): no money; write-off = loss of its month, surplus — no profit;
-- title = reason (damaged / lost / count)
select
  'adjustment', a.id, a.date, a.created_at, a.cancelled_at, a.cancel_reason,
  null, null, null,
  null, null, null,
  a.item_id, i.name, a.qty,
  a.reason, a.comment,
  0, 0, 0, 0, 0,
  case when a.qty < 0 then -coalesce(a.total_cost, 0) else 0 end,
  0,
  null, null, null, null,
  case when a.qty < 0 then -coalesce(a.total_cost, 0) else coalesce(a.total_cost, 0) end
from public.stock_adjustments a
join public.items i on i.id = a.item_id;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all on function public.recost_item(uuid) from public, anon, authenticated;
revoke all on function public.trg_item_archive_guard() from public, anon, authenticated;
revoke all on function public.trg_item_unit_guard() from public, anon, authenticated;
revoke all on function public.trg_item_no_delete() from public, anon, authenticated;
revoke all on function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text) from public, anon;
revoke all on function public.cancel_stock_adjustment(uuid, text) from public, anon;
revoke all on function public.delete_item(uuid) from public, anon;
grant execute on function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text) to authenticated;
grant execute on function public.cancel_stock_adjustment(uuid, text) to authenticated;
grant execute on function public.delete_item(uuid) to authenticated;
