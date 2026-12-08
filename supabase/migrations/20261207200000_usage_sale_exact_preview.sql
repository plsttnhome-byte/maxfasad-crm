-- Exact FIFO cost of a usage and of a sale before saving (agreed with the owner on 07.12.2026).
--
-- Problem: the «Використано на об'єкті» and «Продаж» forms estimated cost as quantity × the item's
-- average cost, while the engine saves FIFO (oldest batches first, by date). With batches at
-- different prices the form showed one number and the record got another; the form never showed
-- which purchases the cost came from.
--
-- Fix, the same way as the write-off (20261207180000): preview_stock_change already runs the very
-- same save function inside a savepoint and rolls it back. It now also returns `self` for
-- save_usage and save_sale — the record exactly as the engine would save it: its cost and the
-- batches it takes (purchase date, quantity, value). For a sale — per line.
-- stock_record_sources() gives the same «where the cost came from» for one record; the preview
-- uses it, and the cards of saved records read the same allocations (already readable by the owner).
--
-- Nothing else changes: same engine, same checks, the savepoint is rolled back, nothing is saved;
-- `changes` / `error` and the write-off `self` are exactly as before.

/** Which batches a record took: quantity, value and the purchase of each batch, oldest first. */
create or replace function public.stock_record_sources(
  p_usage uuid default null, p_sale_item uuid default null, p_adjustment uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'qty', a.qty, 'value', a.value,
      'layer', jsonb_build_object('id', l.id, 'date', l.date, 'seq', l.seq,
        'purchase', case when p.id is null then null else
          jsonb_build_object('date', p.date, 'qty', p.qty, 'unit_cost', p.unit_cost) end))
    order by l.date, l.seq), '[]'::jsonb)
  from public.stock_allocations a
  join public.stock_layers l on l.id = a.layer_id
  left join public.purchases p on p.id = l.purchase_id
  where (p_usage is not null and a.usage_id = p_usage)
     or (p_sale_item is not null and a.sale_item_id = p_sale_item)
     or (p_adjustment is not null and a.adjustment_id = p_adjustment)
$$;

revoke all on function public.stock_record_sources(uuid, uuid, uuid) from public, anon;
grant execute on function public.stock_record_sources(uuid, uuid, uuid) to authenticated;

create or replace function public.preview_stock_change(p_fn text, p_args jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  call text;
  before jsonb;
  after jsonb;
  self_id text := p_args ->> 'p_id';
  failed text;
  saved_id uuid;
  self jsonb;
begin
  if p_fn is null or p_fn not in ('save_purchase', 'cancel_purchase', 'save_usage', 'cancel_usage',
      'save_sale', 'cancel_sale', 'save_stock_adjustment', 'cancel_stock_adjustment') then
    raise exception 'Невідома дія' using errcode = '22023';
  end if;
  if p_args is null or jsonb_typeof(p_args) <> 'object' then
    raise exception 'Невідомі параметри' using errcode = '22023';
  end if;
  select string_agg(format('%I => %s', e.key,
           case when jsonb_typeof(e.value) = 'null' then 'NULL' else quote_literal(e.value #>> '{}') end),
         ', ')
    into call
    from jsonb_each(p_args) e;

  before := public.stock_cost_snapshot();
  begin
    if p_fn in ('save_stock_adjustment', 'save_usage', 'save_sale') then
      -- the record itself (new or changed), exactly as the engine would save it
      execute format('select public.%I(%s)', p_fn, coalesce(call, '')) into saved_id;
      if p_fn = 'save_stock_adjustment' then
        select jsonb_build_object(
            'total', a.total_cost,
            'qty', -a.qty,
            'manual', a.unit_cost is not null,
            'auto_total', coalesce((select sum(al.value) from public.stock_allocations al
                                    where al.adjustment_id = a.id), 0),
            'lines', public.stock_record_sources(p_adjustment => a.id))
          into self
          from public.stock_adjustments a
          where a.id = saved_id;
      elsif p_fn = 'save_usage' then
        select jsonb_build_object(
            'total', u.total_cost,
            'qty', u.qty,
            'lines', public.stock_record_sources(p_usage => u.id))
          into self
          from public.usages u
          where u.id = saved_id;
      else
        select jsonb_build_object(
            'total', coalesce(sum(si.cost), 0),
            'items', coalesce(jsonb_agg(jsonb_build_object(
                'item_id', si.item_id, 'qty', si.qty, 'cost', si.cost, 'revenue', si.revenue,
                'lines', public.stock_record_sources(p_sale_item => si.id))
              order by si.seq), '[]'::jsonb))
          into self
          from public.sale_items si
          where si.sale_id = saved_id and si.cancelled_at is null;
      end if;
    else
      execute format('select public.%I(%s)', p_fn, coalesce(call, ''));
    end if;
    after := public.stock_cost_snapshot();
    raise exception 'preview-rollback' using errcode = 'P0002';
  exception when others then
    if sqlstate <> 'P0002' or sqlerrm <> 'preview-rollback' then
      failed := sqlerrm;
    end if;
  end;
  if failed is not null then
    return jsonb_build_object('error', failed, 'changes', '[]'::jsonb);
  end if;

  -- other records only: not the record itself (and not the lines of the same sale)
  return jsonb_build_object('changes', coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', b.key, 'kind', b.value ->> 'kind', 'date', b.value ->> 'date',
        'item', b.value ->> 'item', 'target', b.value ->> 'target',
        'completed', (b.value ->> 'completed')::boolean,
        'old', (b.value ->> 'cost')::numeric, 'new', (a.value ->> 'cost')::numeric)
      order by b.value ->> 'date', b.value ->> 'target', b.key)
    from jsonb_each(before) b
    join jsonb_each(after) a on a.key = b.key
    where (a.value -> 'cost') is distinct from (b.value -> 'cost')
      and (self_id is null
           or (b.key <> self_id and coalesce(b.value ->> 'sale_id', '') <> self_id))
  ), '[]'::jsonb))
  || case when self is null then '{}'::jsonb else jsonb_build_object('self', self) end;
end;
$$;

revoke all on function public.preview_stock_change(text, jsonb) from public, anon;
grant execute on function public.preview_stock_change(text, jsonb) to authenticated;
