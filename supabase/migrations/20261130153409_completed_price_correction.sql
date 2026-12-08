-- Price correction of a completed object (request 30.11.2026).
-- Example: the price was entered as 120 000 instead of 12 000 and the object was completed.
--
-- Model (unchanged): final_price / final_materials_cost / final_expenses_cost / final_profit and
-- completed_at are a snapshot that never changes; every change after completion is a correction in the
-- month of the change (stage 6). A price correction follows the same rule:
--   - correct_completed_price() changes objects.price (only for a completed, not archived object),
--     status and completion stay as they are — there is no way back to work;
--   - the change is written to operation_history (table 'objects', old/new price, real moment);
--   - v_operations gets a correction row: profit = new − old (Kyiv date of the change), revenue 0.
-- Business profit = Σ profit of v_operations rows, so the change is counted exactly once.
-- The actual profit of the object = final_profit + Σ its corrections.
-- Users still cannot change the price of a completed object directly: trg_object_guard lets the price
-- change only inside correct_completed_price() (transaction-local setting, same idea as
-- app.change_source of recost_item).

-- ---------------------------------------------------------------------------
-- trg_object_guard: identical to stage 7 except the price condition
-- ---------------------------------------------------------------------------

create or replace function public.trg_object_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  st record;
begin
  if tg_op = 'UPDATE' and old.completed_at is not null then
    -- price: only correct_completed_price() (it sets app.price_correction for its own transaction)
    if (new.price is distinct from old.price
        and coalesce(current_setting('app.price_correction', true), '') <> 'on')
       or new.status_id is distinct from old.status_id
       or new.completed_at is distinct from old.completed_at
       or new.final_price is distinct from old.final_price
       or new.final_materials_cost is distinct from old.final_materials_cost
       or new.final_expenses_cost is distinct from old.final_expenses_cost
       or new.final_profit is distinct from old.final_profit then
      raise exception 'Об''єкт завершено: вартість, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
    if new.estimate_approved_at is distinct from old.estimate_approved_at
       or new.estimate_changed_at is distinct from old.estimate_changed_at then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.estimate_approved_at is distinct from old.estimate_approved_at then
    if old.archived_at is not null and new.archived_at is not null then
      raise exception 'Об''єкт в архіві: кошторис лише для перегляду' using errcode = '42501';
    end if;
    if new.estimate_approved_at is not null then
      perform 1 from public.estimate_lines l where l.object_id = new.id and l.section = 'client';
      if not found then
        raise exception 'У кошторисі для клієнта немає рядків' using errcode = '23514';
      end if;
      new.estimate_approved_at := clock_timestamp();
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

-- ---------------------------------------------------------------------------
-- correct_completed_price
-- ---------------------------------------------------------------------------

create or replace function public.correct_completed_price(p_object_id uuid, p_new_price numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  o public.objects;
  v_new numeric(14, 2);
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  select * into o from public.objects where id = p_object_id and owner_id = uid for update;
  if not found then
    raise exception 'Об''єкт не знайдено' using errcode = '23503';
  end if;
  if o.completed_at is null then
    raise exception 'Об''єкт ще не завершено — змініть вартість у формі об''єкта' using errcode = '23514';
  end if;
  if o.archived_at is not null then
    raise exception 'Об''єкт в архіві — поверніть його з архіву, щоб виправити вартість'
      using errcode = '23514';
  end if;
  if p_new_price is null or p_new_price < 0 then
    raise exception 'Вкажіть нову вартість робіт' using errcode = '23514';
  end if;
  v_new := round(p_new_price, 2);
  if v_new = o.price then
    raise exception 'Нова вартість така сама, як зараз' using errcode = '23514';
  end if;

  perform set_config('app.price_correction', 'on', true);
  update public.objects set price = v_new where id = o.id;
  perform set_config('app.price_correction', '', true);

  insert into public.operation_history
    (owner_id, table_name, record_id, action, old_values, new_values, source, changed_at)
  values (
    uid, 'objects', o.id, 'update',
    jsonb_build_object('price', o.price), jsonb_build_object('price', v_new),
    'user', clock_timestamp()
  );
end;
$$;

revoke all on function public.trg_object_guard() from public, anon, authenticated;
revoke all on function public.correct_completed_price(uuid, numeric) from public, anon;
grant execute on function public.correct_completed_price(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- v_operations: identical to stage 8 + price corrections (last branch)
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
  null::numeric(14, 2) as new_value
from public.client_payments p
join public.objects o on o.id = p.object_id
join public.clients c on c.id = o.client_id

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
  null, null, null, null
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
  null, null, null, null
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
  null, null, null, null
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
  null, null, null, null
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
  null, null, null, null
from public.objects o
join public.clients c on c.id = o.client_id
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
  case when h.action = 'cancel' then null else (h.new_values ->> f.col)::numeric(14, 2) end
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
-- price corrections of completed objects (this migration): profit = new − old (a higher price is more
-- profit), Kyiv date of the change; revenue stays 0 like every correction row (finance takes revenue
-- from completion / sale rows only), so nothing is counted twice: final_price / final_profit never change.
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
  (h.new_values ->> 'price')::numeric(14, 2)
from public.operation_history h
join public.objects o on o.id = h.record_id
where h.table_name = 'objects'
  and o.completed_at is not null
  and h.changed_at > o.completed_at
  and (h.old_values -> 'price') is distinct from (h.new_values -> 'price');
