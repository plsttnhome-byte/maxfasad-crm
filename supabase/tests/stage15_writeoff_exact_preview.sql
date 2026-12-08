-- Exact write-off sum before saving (migration 20261207180000): preview_stock_change returns `self` —
-- the write-off as the engine would save it on ITS date. One transaction, always rolled back.
-- Every failed check aborts with "FAIL …".
--
-- Manual test of 06.12.2026: purchases 01.12 10 × 100, 02.12 10 × 120; usages 03.12 (5), 06.12 (3).
-- Write-off of 4 m²: dated 02.12 → 4 × 100 = 400; dated 06.12 → 2 × 100 + 2 × 120 = 440.

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000015a1', 'authenticated', 'authenticated', 'stage15-a@test.local');

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;
create function pg_temp.is_true(label text, ok boolean) returns void
language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'FAIL %', label;
  end if;
end $$;
grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.is_true(text, boolean) to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000015a1","role":"authenticated"}', true);
select public.ensure_starter_data();

do $$
declare
  unit uuid := (select id from public.units order by sort, name limit 1);
  it uuid;
  c uuid;
  o uuid;
  u6 uuid;
  wo uuid;
  pv jsonb;
  st jsonb;
  hist bigint;
begin
  insert into public.items (name, unit_id) values ('Тест списання', unit) returning id into it;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт', 'Об''єкт', 1000)
    returning id into o;
  perform public.save_purchase(null, date '2026-12-01', it, 10, 100, '');
  perform public.save_purchase(null, date '2026-12-02', it, 10, 120, '');
  perform public.save_usage(null, date '2026-12-03', o, it, 5, '');
  u6 := public.save_usage(null, date '2026-12-06', o, it, 3, '');
  perform pg_temp.eq('usage 06.12 before', (select total_cost from public.usages where id = u6), 300);
  st := (select jsonb_build_array(stock_qty, stock_value) from public.items where id = it);
  perform pg_temp.is_true('stock 12 / 1400', st = '[12, 1400]'::jsonb);
  hist := (select count(*) from public.operation_history);

  -- ===== 02.12: on its date the first purchase is still whole → 4 × 100 = 400 =====
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', it, 'p_date', '2026-12-02', 'p_reason', 'writeoff', 'p_qty', 4,
    'p_unit_cost', null, 'p_comment', ''));
  perform pg_temp.is_true('02.12 no error: ' || pv::text, pv -> 'error' is null);
  perform pg_temp.eq('02.12 total', (pv #>> '{self,total}')::numeric, 400);
  perform pg_temp.eq('02.12 auto total', (pv #>> '{self,auto_total}')::numeric, 400);
  perform pg_temp.eq('02.12 qty', (pv #>> '{self,qty}')::numeric, 4);
  perform pg_temp.is_true('02.12 automatic', (pv #>> '{self,manual}')::boolean = false);
  perform pg_temp.eq('02.12 one source', jsonb_array_length(pv #> '{self,lines}'), 1);
  perform pg_temp.eq('02.12 source qty', (pv #>> '{self,lines,0,qty}')::numeric, 4);
  perform pg_temp.eq('02.12 source value', (pv #>> '{self,lines,0,value}')::numeric, 400);
  perform pg_temp.is_true('02.12 source = purchase 01.12 × 100',
    pv #>> '{self,lines,0,layer,purchase,date}' = '2026-12-01'
    and (pv #>> '{self,lines,0,layer,purchase,unit_cost}')::numeric = 100);
  -- the other record that changes: usage 06.12 300 → 340 (1 × 100 + 2 × 120)
  perform pg_temp.eq('02.12 one other change', jsonb_array_length(pv -> 'changes'), 1);
  perform pg_temp.eq('02.12 usage old', (pv #>> '{changes,0,old}')::numeric, 300);
  perform pg_temp.eq('02.12 usage new', (pv #>> '{changes,0,new}')::numeric, 340);

  -- ===== 06.12: two batches → 2 × 100 + 2 × 120 = 440 =====
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', it, 'p_date', '2026-12-06', 'p_reason', 'writeoff', 'p_qty', 4,
    'p_unit_cost', null, 'p_comment', ''));
  perform pg_temp.eq('06.12 total', (pv #>> '{self,total}')::numeric, 440);
  perform pg_temp.eq('06.12 two sources', jsonb_array_length(pv #> '{self,lines}'), 2);
  perform pg_temp.is_true('06.12 2 × 100 from 01.12',
    (pv #>> '{self,lines,0,qty}')::numeric = 2 and (pv #>> '{self,lines,0,value}')::numeric = 200
    and pv #>> '{self,lines,0,layer,purchase,date}' = '2026-12-01');
  perform pg_temp.is_true('06.12 2 × 120 from 02.12',
    (pv #>> '{self,lines,1,qty}')::numeric = 2 and (pv #>> '{self,lines,1,value}')::numeric = 240
    and pv #>> '{self,lines,1,layer,purchase,date}' = '2026-12-02');
  perform pg_temp.eq('06.12 no other change', jsonb_array_length(pv -> 'changes'), 0);

  -- ===== manual price: the sum is quantity × entered price; FIFO part shown separately =====
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', it, 'p_date', '2026-12-02', 'p_reason', 'writeoff', 'p_qty', 4,
    'p_unit_cost', 110, 'p_comment', ''));
  perform pg_temp.eq('manual total', (pv #>> '{self,total}')::numeric, 440);
  perform pg_temp.eq('manual auto total', (pv #>> '{self,auto_total}')::numeric, 400);
  perform pg_temp.is_true('manual flag', (pv #>> '{self,manual}')::boolean);

  -- ===== impossible: not enough on its date → error, no self =====
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', it, 'p_date', '2026-12-01', 'p_reason', 'writeoff', 'p_qty', 11,
    'p_unit_cost', null, 'p_comment', ''));
  perform pg_temp.is_true('shortage error: ' || pv::text, pv ->> 'error' like 'Не вистачає товару%');
  perform pg_temp.is_true('shortage: no self', pv -> 'self' is null);

  -- ===== nothing was saved by any preview =====
  perform pg_temp.eq('no write-off saved', (select count(*) from public.stock_adjustments where item_id = it), 0);
  perform pg_temp.is_true('stock unchanged', (select jsonb_build_array(stock_qty, stock_value) from public.items where id = it) = st);
  perform pg_temp.eq('usage unchanged', (select total_cost from public.usages where id = u6), 300);
  perform pg_temp.eq('no history', (select count(*) from public.operation_history), hist);

  -- ===== change of an existing write-off: the preview is the changed one =====
  wo := public.save_stock_adjustment(it, date '2026-12-02', 'writeoff', 4, null, '');
  perform pg_temp.eq('saved 02.12 = preview', (select total_cost from public.stock_adjustments where id = wo), 400);
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', it, 'p_date', '2026-12-02', 'p_reason', 'writeoff', 'p_qty', 6,
    'p_unit_cost', null, 'p_comment', '', 'p_id', wo));
  perform pg_temp.eq('change to 6 → 600', (pv #>> '{self,total}')::numeric, 600);
  perform pg_temp.eq('still saved 400', (select total_cost from public.stock_adjustments where id = wo), 400);

  -- other actions: same answer as before (no self)
  pv := public.preview_stock_change('cancel_stock_adjustment', jsonb_build_object('p_id', wo, 'p_reason', 'x'));
  perform pg_temp.is_true('cancel: no self', pv -> 'self' is null);
  perform pg_temp.eq('cancel: usage 340 → 300', (pv #>> '{changes,0,new}')::numeric, 300);
end $$;

select 'stage15: all checks passed' as result;

rollback;
