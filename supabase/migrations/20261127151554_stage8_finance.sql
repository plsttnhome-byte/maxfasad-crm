-- Stage 8: finance overview, home page, operations list, CSV.
-- docs/PLAN.md v15, sections 2–4, 8, 10–11 (scenario Н «в Огляді до гривні; деталізації = рядкам»).
--
-- ONE read-only view, v_operations: every record that moves money, stock or profit — one row each.
-- All finance numbers (money, stock, profit, margins, breakdowns, home page, CSV) are sums of these
-- rows over a period, so every total is exactly the sum of the rows its drill-down shows.
-- No tables, no functions, no triggers; nothing is written. The financial model is unchanged:
--
--   ГРОШІ   money_in  = payments + sales.amount_received          (business date)
--           money_out = purchases.total + expenses.amount          (business date)
--   СКЛАД   stock_in  = purchases.total; stock_out_objects = usages.total_cost;
--           stock_out_sales = Σ sale_items.cost                    (business date)
--   ПРИБУТОК profit   = completion: final_profit                   (Kyiv date of completed_at)
--                      + sale: amount_received − Σ cost           (business date)
--                      + correction: old − new (cancel: new = 0)  (Kyiv date of the change)
--                      − expense WITHOUT object                   (business date)
--           Purchases, payments, usages and object expenses have profit 0: a purchase never enters
--           profit; object expenses and used materials enter once — through final_profit at completion
--           and, after it, only through corrections (no double counting).
--
-- Cancelled records stay in the list (cancelled_at set) and are excluded from every sum.
-- Completion and correction rows are never cancelled; they carry no money and no stock.
-- plan v15 named a second view, v_month_overview: not needed — any period (month or custom range)
-- is the sum of v_operations rows, which also keeps «деталізація = рядку» true by construction.

create view public.v_operations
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
  and (h.action = 'cancel' or (h.old_values -> f.col) is distinct from (h.new_values -> f.col));

revoke all on public.v_operations from anon, authenticated;
grant select on public.v_operations to authenticated;
