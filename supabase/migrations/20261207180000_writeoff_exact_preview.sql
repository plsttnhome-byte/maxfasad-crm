-- Exact sum of a write-off before saving (agreed with the owner on 06.12.2026).
--
-- Problem: the «Списати зі складу» form estimated a back-dated write-off from TODAY's batches.
-- Example: purchases 01.12 10 × 100, 02.12 10 × 120, usages 03.12 (5) and 06.12 (3). A write-off of
-- 4 m² dated 02.12 was shown as 2 × 100 + 2 × 120 = 440, but the engine saved 4 × 100 = 400 (on 02.12
-- the first purchase was still whole). The confirmation dialog showed only OTHER records.
--
-- Fix: preview_stock_change already runs the very same save_stock_adjustment inside a savepoint and
-- rolls it back. For save_stock_adjustment it now also returns `self` — what the write-off itself
-- would be after saving, taken from that same run: its sum, the FIFO part of it and the batches it
-- takes (date, quantity, value, the purchase). Nothing else changes: same engine, same checks, the
-- savepoint is rolled back, nothing is saved; `changes` / `error` are exactly as before.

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
    if p_fn = 'save_stock_adjustment' then
      -- the write-off itself (new or changed), exactly as the engine would save it
      execute format('select public.%I(%s)', p_fn, coalesce(call, '')) into saved_id;
      select jsonb_build_object(
          'total', a.total_cost,
          'qty', -a.qty,
          'manual', a.unit_cost is not null,
          'auto_total', coalesce((select sum(al.value) from public.stock_allocations al
                                  where al.adjustment_id = a.id), 0),
          'lines', coalesce((
            select jsonb_agg(jsonb_build_object(
                'qty', al.qty, 'value', al.value,
                'layer', jsonb_build_object('id', l.id, 'date', l.date, 'seq', l.seq,
                  'purchase', case when p.id is null then null else
                    jsonb_build_object('date', p.date, 'qty', p.qty, 'unit_cost', p.unit_cost) end))
              order by l.date, l.seq)
            from public.stock_allocations al
            join public.stock_layers l on l.id = al.layer_id
            left join public.purchases p on p.id = l.purchase_id
            where al.adjustment_id = a.id), '[]'::jsonb))
        into self
        from public.stock_adjustments a
        where a.id = saved_id;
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
