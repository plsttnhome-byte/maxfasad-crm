-- Checks after seed_2026.sql (read-only). One report: section | key | value.
-- section «check»: every value must be 0 — always. Section «seed-check»: 0 right after seed_2026.sql
-- (records entered by hand later may differ). The rest is the expected picture of 2026 for manual review.
-- Runs in the same transaction as the seed (dry run) or alone on the committed data (also with
-- --read-only: no function that needs EXECUTE rights is called).

with
mv as (
  select i.id, i.name, i.stock_qty, i.stock_value,
    coalesce((select sum(qty) from public.purchases p where p.item_id = i.id and p.cancelled_at is null), 0)
    - coalesce((select sum(qty) from public.usages u where u.item_id = i.id and u.cancelled_at is null), 0)
    - coalesce((select sum(si.qty) from public.sale_items si join public.sales s on s.id = si.sale_id
                where si.item_id = i.id and si.cancelled_at is null and s.cancelled_at is null), 0)
    + coalesce((select sum(qty) from public.stock_adjustments a where a.item_id = i.id and a.cancelled_at is null), 0)
      as qty_by_records,
    coalesce((select sum(remaining_qty) from public.stock_layers l where l.item_id = i.id), 0) as qty_layers,
    coalesce((select sum(remaining_value) from public.stock_layers l where l.item_id = i.id), 0) as value_layers
  from public.items i),
checks(k, v) as (values
  ('stock: qty ≠ records', (select count(*) from mv where stock_qty <> qty_by_records)),
  ('stock: qty ≠ FIFO batches', (select count(*) from mv where stock_qty <> qty_layers)),
  ('stock: value ≠ FIFO batches', (select count(*) from mv where stock_value <> value_layers)),
  ('stock: negative', (select count(*) from mv where stock_qty < 0 or stock_value < 0)),
  ('FIFO: negative batch', (select count(*) from public.stock_layers where remaining_qty < 0 or remaining_value < 0)),
  ('usages: cost missing', (select count(*) from public.usages where cancelled_at is null and total_cost is null)),
  ('usages: cost ≠ allocations', (select count(*) from public.usages u where u.cancelled_at is null
     and u.total_cost <> coalesce((select sum(value) from public.stock_allocations a where a.usage_id = u.id), 0))),
  ('sales: cost ≠ allocations', (select count(*) from public.sale_items si where si.cancelled_at is null
     and si.cost <> coalesce((select sum(value) from public.stock_allocations a where a.sale_item_id = si.id), 0))),
  ('sales: Σ revenue ≠ received', (select count(*) from public.sales s where s.cancelled_at is null
     and s.amount_received <> coalesce((select sum(revenue) from public.sale_items si
                                        where si.sale_id = s.id and si.cancelled_at is null), 0))),
  ('objects: paid > price', (select count(*) from public.v_object_summary where price is not null and paid > price)),
  ('completed: final ≠ price − costs', (select count(*) from public.objects where completed_at is not null
     and final_profit <> final_price - final_materials_cost - final_expenses_cost)),
  ('completed: records after completion', (select count(*) from (
     select 1 from public.usages u join public.objects o on o.id = u.object_id
      where o.completed_at is not null and u.cancelled_at is null
        and u.date > (o.completed_at at time zone 'Europe/Kyiv')::date
     union all
     select 1 from public.expenses e join public.objects o on o.id = e.object_id
      where o.completed_at is not null and e.cancelled_at is null
        and e.date > (o.completed_at at time zone 'Europe/Kyiv')::date) x)),
  ('dates outside 2026-01-01…today', (select count(*) from public.v_operations
     where kind not in ('correction')
       and (date < date '2026-01-01' or date > (now() at time zone 'Europe/Kyiv')::date))),
  ('records of a missing owner', (select count(*) from public.objects where owner_id not in (select id from auth.users))),
  ('archived item with stock', (select count(*) from public.items where archived_at is not null and stock_qty <> 0)),
  -- links: every record and what it points to belong to the same owner
  ('link: object → client of another owner', (select count(*) from public.objects o
     join public.clients c on c.id = o.client_id where c.owner_id <> o.owner_id)),
  ('link: payment → object of another owner', (select count(*) from public.client_payments p
     join public.objects o on o.id = p.object_id where o.owner_id <> p.owner_id)),
  ('link: expense → object / category of another owner', (select count(*) from public.expenses e
     left join public.objects o on o.id = e.object_id
     left join public.expense_categories c on c.id = e.category_id
     where o.owner_id <> e.owner_id or c.owner_id <> e.owner_id)),
  ('link: expense without category and name', (select count(*) from public.expenses
     where category_id is null and coalesce(btrim(category_name), '') = '')),
  ('link: usage → object / item of another owner', (select count(*) from public.usages u
     join public.objects o on o.id = u.object_id join public.items i on i.id = u.item_id
     where o.owner_id <> u.owner_id or i.owner_id <> u.owner_id)),
  ('link: purchase → item of another owner', (select count(*) from public.purchases p
     join public.items i on i.id = p.item_id where i.owner_id <> p.owner_id)),
  ('link: write-off → item of another owner', (select count(*) from public.stock_adjustments a
     join public.items i on i.id = a.item_id where i.owner_id <> a.owner_id)),
  ('link: item → unit of another owner', (select count(*) from public.items i
     join public.units u on u.id = i.unit_id where u.owner_id <> i.owner_id)),
  ('link: estimate line → object / item / category of another owner', (select count(*)
     from public.estimate_lines l join public.objects o on o.id = l.object_id
     left join public.items i on i.id = l.item_id
     left join public.expense_categories c on c.id = l.category_id
     where o.owner_id <> l.owner_id or i.owner_id <> l.owner_id or c.owner_id <> l.owner_id)),
  ('link: sale → client of another owner', (select count(*) from public.sales s
     join public.clients c on c.id = s.client_id where c.owner_id <> s.owner_id)),
  ('link: sale line → sale / item of another owner', (select count(*) from public.sale_items si
     join public.sales s on s.id = si.sale_id join public.items i on i.id = si.item_id
     where s.owner_id <> si.owner_id or i.owner_id <> si.owner_id)),
  ('link: sale line active in a cancelled sale', (select count(*) from public.sale_items si
     join public.sales s on s.id = si.sale_id where s.cancelled_at is not null and si.cancelled_at is null)),
  ('link: FIFO row → item of another owner', (select count(*) from (
     select l.owner_id, i.owner_id as item_owner from public.stock_layers l join public.items i on i.id = l.item_id
     union all
     select a.owner_id, i.owner_id from public.stock_allocations a join public.items i on i.id = a.item_id) x
     where x.owner_id <> x.item_owner)),
  ('link: FIFO allocation of a cancelled record', (select count(*) from public.stock_allocations a
     left join public.usages u on u.id = a.usage_id
     left join public.sale_items si on si.id = a.sale_item_id
     left join public.stock_adjustments sa on sa.id = a.adjustment_id
     where u.cancelled_at is not null or si.cancelled_at is not null or sa.cancelled_at is not null)),
  -- archive (this seed archives nothing: any active record on an archived object / item is unexpected)
  ('archive: active records on an archived object', (select count(*) from public.objects o
     where o.archived_at is not null and (
       exists (select 1 from public.usages u where u.object_id = o.id and u.cancelled_at is null)
       or exists (select 1 from public.expenses e where e.object_id = o.id and e.cancelled_at is null)
       or exists (select 1 from public.client_payments p where p.object_id = o.id and p.cancelled_at is null)))),
  ('archive: active records on an archived item', (select count(*) from public.items i
     where i.archived_at is not null and (
       exists (select 1 from public.purchases p where p.item_id = i.id and p.cancelled_at is null)
       or exists (select 1 from public.usages u where u.item_id = i.id and u.cancelled_at is null)
       or exists (select 1 from public.sale_items si where si.item_id = i.id and si.cancelled_at is null)))),
  ('archive: archived client with an active object', (select count(*) from public.clients c
     where c.archived_at is not null and exists (select 1 from public.objects o
       where o.client_id = c.id and o.archived_at is null and o.completed_at is null))),
  -- FIFO: every batch = what active records took from it + what is left
  ('FIFO: batch qty ≠ taken + left', (select count(*) from public.stock_layers l
     where l.qty <> l.remaining_qty + coalesce((select sum(a.qty) from public.stock_allocations a
       left join public.usages u on u.id = a.usage_id
       left join public.sale_items si on si.id = a.sale_item_id
       left join public.stock_adjustments sa on sa.id = a.adjustment_id
       where a.layer_id = l.id and u.cancelled_at is null and si.cancelled_at is null and sa.cancelled_at is null), 0))),
  -- technical times (seed_2026: every record as if entered on its business day)
  ('tech: time in the future', (select count(*) from (
     select created_at as t from public.clients union all select created_at from public.objects
     union all select created_at from public.items union all select created_at from public.estimate_lines
     union all select created_at from public.purchases union all select created_at from public.usages
     union all select created_at from public.sales union all select created_at from public.stock_adjustments
     union all select created_at from public.client_payments union all select created_at from public.expenses
     union all select changed_at from public.operation_history
     union all select completed_at from public.objects) x where t > now())),
  ('tech: object created after its first record', (select count(*) from public.objects o where o.created_at > (
     select min(t) from (select min(created_at) as t from public.client_payments where object_id = o.id
       union all select min(created_at) from public.expenses where object_id = o.id
       union all select min(created_at) from public.usages where object_id = o.id
       union all select min(created_at) from public.estimate_lines where object_id = o.id) z))),
  ('tech: client created after its object', (select count(*) from public.objects o join public.clients c on c.id = o.client_id
     where c.created_at > o.created_at)),
  ('tech: item created after its first purchase', (select count(*) from public.items i
     where i.created_at > (select min(created_at) from public.purchases p where p.item_id = i.id))),
  -- history: created → changed → cancelled, one save = one event (rows within 1 s)
  ('history: change before the record was created / after it was cancelled', (select count(*)
     from public.operation_history h join (
       select id, created_at, cancelled_at from public.purchases
       union all select id, created_at, cancelled_at from public.usages
       union all select id, created_at, cancelled_at from public.sales
       union all select id, created_at, cancelled_at from public.sale_items
       union all select id, created_at, cancelled_at from public.stock_adjustments
       union all select id, created_at, cancelled_at from public.client_payments
       union all select id, created_at, cancelled_at from public.expenses
       union all select id, created_at, null from public.objects) t on t.id = h.record_id
     where h.changed_at < t.created_at or h.changed_at > t.cancelled_at + interval '1 minute')),
  ('history: cancelled record without its cancel event at that moment', (select count(*) from (
     select 'purchases' as tn, id, cancelled_at from public.purchases where cancelled_at is not null
     union all select 'usages', id, cancelled_at from public.usages where cancelled_at is not null
     union all select 'sales', id, cancelled_at from public.sales where cancelled_at is not null
     union all select 'sale_items', id, cancelled_at from public.sale_items where cancelled_at is not null
     union all select 'stock_adjustments', id, cancelled_at from public.stock_adjustments where cancelled_at is not null
     union all select 'client_payments', id, cancelled_at from public.client_payments where cancelled_at is not null
     union all select 'expenses', id, cancelled_at from public.expenses where cancelled_at is not null) c
     where not exists (select 1 from public.operation_history h where h.table_name = c.tn and h.record_id = c.id
                         and h.action = 'cancel'
                         and h.changed_at between c.cancelled_at and c.cancelled_at + interval '1 minute'))),
  ('history: snapshot created_at ≠ the record', (select count(*) from public.operation_history h join (
       select id, created_at from public.purchases union all select id, created_at from public.usages
       union all select id, created_at from public.sales union all select id, created_at from public.sale_items
       union all select id, created_at from public.stock_adjustments union all select id, created_at from public.client_payments
       union all select id, created_at from public.expenses) t on t.id = h.record_id
     where (h.old_values ? 'created_at' and (h.old_values ->> 'created_at')::timestamptz <> t.created_at)
        or (h.new_values ? 'created_at' and (h.new_values ->> 'created_at')::timestamptz <> t.created_at))),
  ('history: correction not after completion', (select count(*) from public.v_operations c
     join public.objects o on o.id = c.object_id where c.kind = 'correction' and c.happened_at <= o.completed_at)),
  ('public triggers disabled', (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgenabled = 'D'))),
-- right after seed_2026.sql only: records entered by hand later (back-dated records, a re-cost
-- caused by a new back-dated purchase, an estimate edited after approval) may legitimately differ
seed_checks(k, v) as (values
  ('tech: operation created on another day (test data)', (select count(*) from (
     select date, created_at from public.purchases union all select date, created_at from public.usages
     union all select date, created_at from public.sales union all select date, created_at from public.stock_adjustments
     union all select date, created_at from public.client_payments union all select date, created_at from public.expenses) x
     where (created_at at time zone 'Europe/Kyiv')::date <> date)),
  ('tech: estimate changed after approval (test data)', (select count(*) from public.objects
     where estimate_changed_at > estimate_approved_at)),
  ('history: automatic re-cost apart from its change (> 1 s)', (select count(*) from public.operation_history r
     where r.source = 'recost' and not exists (select 1 from public.operation_history u
       where u.owner_id = r.owner_id and u.source <> 'recost' and u.changed_at <= r.changed_at
         and r.changed_at - u.changed_at < interval '1 second')))),
counts(k, v) as (values
  ('clients', (select count(*) from public.clients)),
  ('objects', (select count(*) from public.objects)),
  ('objects completed', (select count(*) from public.objects where completed_at is not null)),
  ('estimate lines', (select count(*) from public.estimate_lines)),
  ('items', (select count(*) from public.items)),
  ('purchases (cancelled)', (select count(*) from public.purchases)),
  ('usages', (select count(*) from public.usages)),
  ('sales / lines', (select count(*) from public.sales)),
  ('stock write-offs', (select count(*) from public.stock_adjustments)),
  ('payments', (select count(*) from public.client_payments)),
  ('expenses', (select count(*) from public.expenses)),
  ('operation history', (select count(*) from public.operation_history)),
  ('cancelled records', (select (select count(*) from public.purchases where cancelled_at is not null)
     + (select count(*) from public.usages where cancelled_at is not null)
     + (select count(*) from public.client_payments where cancelled_at is not null)
     + (select count(*) from public.expenses where cancelled_at is not null)
     + (select count(*) from public.sales where cancelled_at is not null)
     + (select count(*) from public.stock_adjustments where cancelled_at is not null)))),
ops as (select * from public.v_operations where cancelled_at is null),
months as (
  select to_char(date, 'YYYY-MM') as m,
    sum(money_in) as money_in, sum(money_out) as money_out,
    sum(profit) filter (where kind = 'completion') as works,
    sum(profit) filter (where kind = 'sale') as sales,
    sum(profit) filter (where kind = 'correction') as corrections,
    sum(profit) filter (where kind = 'adjustment') as writeoffs,
    sum(money_out) filter (where kind = 'expense' and object_id is null) as general,
    sum(profit) as business
  from ops group by 1),
objs as (
  select s.address, s.client_name, s.status_name, s.price, s.paid, s.left_to_pay,
    s.materials_total, s.expenses_total, o.final_profit,
    (o.completed_at at time zone 'Europe/Kyiv')::date as completed,
    (select count(*) from public.estimate_lines e where e.object_id = s.id) as est,
    o.estimate_approved_at is not null as approved
  from public.v_object_summary s join public.objects o on o.id = s.id)
select 'check' as section, k as key, v::text as value from checks
union all select 'seed-check', k, v::text from seed_checks
union all select 'count', k, v::text from counts
union all select 'month', m,
  format('in %s | out %s | works %s | sales %s | corr %s | writeoff %s | general −%s | PROFIT %s',
         money_in, money_out, coalesce(works, 0), coalesce(sales, 0), coalesce(corrections, 0),
         coalesce(writeoffs, 0), coalesce(general, 0), business)
  from months
union all select 'year', '2026',
  format('in %s | out %s | works %s | sales %s | corr %s | writeoff %s | general −%s | PROFIT %s',
         sum(money_in), sum(money_out), sum(coalesce(works, 0)), sum(coalesce(sales, 0)),
         sum(coalesce(corrections, 0)), sum(coalesce(writeoffs, 0)), sum(coalesce(general, 0)), sum(business))
  from months
union all select 'object', address,
  format('%s | %s | price %s | paid %s | left %s | materials %s | expenses %s | profit %s | completed %s | estimate %s%s',
         coalesce(client_name, '—'), status_name, price, paid, left_to_pay, materials_total, expenses_total,
         coalesce(final_profit::text, '—'), coalesce(completed::text, '—'), est,
         case when approved then ' (погоджено)' else '' end)
  from objs
union all select 'stock', i.name, format('%s %s = %s грн', i.stock_qty, u.name, i.stock_value)
  from public.items i join public.units u on u.id = i.unit_id
union all select 'history', table_name || ' ' || action, count(*)::text
  from public.operation_history group by table_name, action
union all select 'correction', to_char(date, 'YYYY-MM-DD') || ' ' || coalesce(object_address, ''), profit::text
  from public.v_operations where kind = 'correction'
union all select 'event', to_char(h.changed_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD HH24:MI:SS.MS'),
  h.table_name || ' ' || h.action || ' (' || h.source || ')'
  from public.operation_history h
order by 1, 2;
