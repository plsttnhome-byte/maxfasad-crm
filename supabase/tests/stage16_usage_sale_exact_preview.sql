-- Exact FIFO cost of a usage and a sale before saving (migration 20261207200000):
-- preview_stock_change returns `self` — the record as the engine would save it on ITS date, with the
-- batches it takes; stock_record_sources gives the same for a saved record. Always rolled back.
-- Every failed check aborts with "FAIL …".
--
-- Data: purchases 01.12 10 × 100, 02.12 10 × 120 (item A); 01.12 10 × 50 (item B).

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000016a1', 'authenticated', 'authenticated', 'stage16-a@test.local');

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
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000016a1","role":"authenticated"}', true);
select public.ensure_starter_data();

do $$
declare
  unit uuid := (select id from public.units order by sort, name limit 1);
  a uuid; b uuid; c uuid; o uuid; u6 uuid; u uuid; s uuid := gen_random_uuid();
  pv jsonb;
  st jsonb;
  hist bigint;
  nrec bigint;
begin
  insert into public.items (name, unit_id) values ('A', unit) returning id into a;
  insert into public.items (name, unit_id) values ('B', unit) returning id into b;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт', 'Об''єкт', 10000)
    returning id into o;
  perform public.save_purchase(null, date '2026-12-01', a, 10, 100, '');
  perform public.save_purchase(null, date '2026-12-02', a, 10, 120, '');
  perform public.save_purchase(null, date '2026-12-01', b, 10, 50, '');
  u6 := public.save_usage(null, date '2026-12-06', o, a, 3, '');
  perform pg_temp.eq('usage 06.12 before', (select total_cost from public.usages where id = u6), 300);
  st := (select jsonb_agg(jsonb_build_array(stock_qty, stock_value) order by name) from public.items where id in (a, b));
  hist := (select count(*) from public.operation_history);
  nrec := (select count(*) from public.usages) + (select count(*) from public.sales) + (select count(*) from public.sale_items);

  -- ===== usage across two batches: 12 = 7 × 100 + 5 × 120 (3 of the first batch are already used) =====
  pv := public.preview_stock_change('save_usage', jsonb_build_object('p_id', null, 'p_date', '2026-12-07',
    'p_object_id', o, 'p_item_id', a, 'p_qty', 12, 'p_comment', ''));
  perform pg_temp.is_true('usage 12 no error: ' || pv::text, pv -> 'error' is null);
  perform pg_temp.eq('usage 12 total', (pv #>> '{self,total}')::numeric, 1300);
  perform pg_temp.eq('usage 12 two sources', jsonb_array_length(pv #> '{self,lines}'), 2);
  perform pg_temp.is_true('usage 12 = 7 × 100 (01.12) + 5 × 120 (02.12)',
    (pv #>> '{self,lines,0,qty}')::numeric = 7 and (pv #>> '{self,lines,0,value}')::numeric = 700
    and pv #>> '{self,lines,0,layer,purchase,date}' = '2026-12-01'
    and (pv #>> '{self,lines,0,layer,purchase,unit_cost}')::numeric = 100
    and (pv #>> '{self,lines,1,qty}')::numeric = 5 and (pv #>> '{self,lines,1,value}')::numeric = 600
    and pv #>> '{self,lines,1,layer,purchase,date}' = '2026-12-02');

  -- ===== fractional quantity =====
  pv := public.preview_stock_change('save_usage', jsonb_build_object('p_id', null, 'p_date', '2026-12-07',
    'p_object_id', o, 'p_item_id', a, 'p_qty', 2.5, 'p_comment', ''));
  perform pg_temp.eq('usage 2,5 total', (pv #>> '{self,total}')::numeric, 250);
  perform pg_temp.eq('usage 2,5 qty', (pv #>> '{self,qty}')::numeric, 2.5);

  -- ===== back date: 03.12, 9 → 9 × 100; the 06.12 usage moves to 1 × 100 + 2 × 120 =====
  pv := public.preview_stock_change('save_usage', jsonb_build_object('p_id', null, 'p_date', '2026-12-03',
    'p_object_id', o, 'p_item_id', a, 'p_qty', 9, 'p_comment', ''));
  perform pg_temp.eq('back date total', (pv #>> '{self,total}')::numeric, 900);
  perform pg_temp.eq('back date one source', jsonb_array_length(pv #> '{self,lines}'), 1);
  perform pg_temp.eq('back date other change', jsonb_array_length(pv -> 'changes'), 1);
  perform pg_temp.eq('06.12 usage 300 → 340', (pv #>> '{changes,0,new}')::numeric, 340);

  -- ===== change of a saved usage: 3 → 12 on 06.12 = 10 × 100 + 2 × 120 =====
  pv := public.preview_stock_change('save_usage', jsonb_build_object('p_id', u6, 'p_date', '2026-12-06',
    'p_object_id', o, 'p_item_id', a, 'p_qty', 12, 'p_comment', ''));
  perform pg_temp.eq('change 3 → 12 total', (pv #>> '{self,total}')::numeric, 1240);
  perform pg_temp.eq('change: no other change', jsonb_array_length(pv -> 'changes'), 0);

  -- ===== not enough on its date → error, no self =====
  pv := public.preview_stock_change('save_usage', jsonb_build_object('p_id', null, 'p_date', '2026-12-01',
    'p_object_id', o, 'p_item_id', a, 'p_qty', 11, 'p_comment', ''));
  perform pg_temp.is_true('usage shortage error', pv ->> 'error' like 'Не вистачає товару%');
  perform pg_temp.is_true('usage shortage: no self', pv -> 'self' is null);

  -- ===== sale: two lines, a fraction and a discount =====
  pv := public.preview_stock_change('save_sale', jsonb_build_object('p_id', s, 'p_is_new', true,
    'p_date', '2026-12-07', 'p_client_id', null, 'p_buyer_name', '', 'p_amount_received', 600,
    'p_comment', '', 'p_lines', jsonb_build_array(
      jsonb_build_object('item_id', a, 'qty', '9', 'list_price', '60'),
      jsonb_build_object('item_id', b, 'qty', '2.5', 'list_price', '40'))));
  perform pg_temp.is_true('sale no error: ' || pv::text, pv -> 'error' is null);
  -- A: 7 × 100 + 2 × 120 = 940; B: 2,5 × 50 = 125
  perform pg_temp.eq('sale total cost', (pv #>> '{self,total}')::numeric, 1065);
  perform pg_temp.eq('sale two lines', jsonb_array_length(pv #> '{self,items}'), 2);
  perform pg_temp.is_true('sale line A: 940 from two batches',
    pv #>> '{self,items,0,item_id}' = a::text and (pv #>> '{self,items,0,cost}')::numeric = 940
    and jsonb_array_length(pv #> '{self,items,0,lines}') = 2);
  perform pg_temp.is_true('sale line B: 2,5 × 50 = 125',
    pv #>> '{self,items,1,item_id}' = b::text and (pv #>> '{self,items,1,cost}')::numeric = 125
    and (pv #>> '{self,items,1,lines,0,qty}')::numeric = 2.5);
  perform pg_temp.eq('sale revenue split = received',
    (pv #>> '{self,items,0,revenue}')::numeric + (pv #>> '{self,items,1,revenue}')::numeric, 600);

  -- ===== nothing was saved by any preview =====
  perform pg_temp.is_true('stock unchanged',
    (select jsonb_agg(jsonb_build_array(stock_qty, stock_value) order by name) from public.items where id in (a, b)) = st);
  perform pg_temp.eq('no new records',
    (select count(*) from public.usages) + (select count(*) from public.sales) + (select count(*) from public.sale_items), nrec);
  perform pg_temp.eq('usage 06.12 unchanged', (select total_cost from public.usages where id = u6), 300);
  perform pg_temp.eq('no history', (select count(*) from public.operation_history), hist);

  -- ===== saved records: the same sources as the preview =====
  u := public.save_usage(null, date '2026-12-07', o, a, 12, '');
  perform pg_temp.eq('saved usage = preview', (select total_cost from public.usages where id = u), 1300);
  perform pg_temp.is_true('saved usage sources',
    (select jsonb_agg(jsonb_build_array(x ->> 'qty', x ->> 'value', x #>> '{layer,purchase,date}'))
       from jsonb_array_elements(public.stock_record_sources(p_usage => u)) x)
    = '[["7.000", "700.00", "2026-12-01"], ["5.000", "600.00", "2026-12-02"]]'::jsonb);
  perform public.save_sale(s, true, date '2026-12-07', null, '', 400, '',
    jsonb_build_array(jsonb_build_object('item_id', b, 'qty', '2.5', 'list_price', '40')));
  -- ===== completed object: only the quantity changes; the preview passes the record's own comment =====
  declare
    o2 uuid; u2 uuid;
  begin
    insert into public.objects (client_id, address, name, price) values (c, 'Завершений', 'Завершений', 5000)
      returning id into o2;
    u2 := public.save_usage(null, date '2026-12-02', o2, b, 2, 'перший шар');
    perform public.complete_object(o2);
    pv := public.preview_stock_change('save_usage', jsonb_build_object('p_id', u2, 'p_date', '2026-12-02',
      'p_object_id', o2, 'p_item_id', b, 'p_qty', 3, 'p_comment', 'перший шар'));
    perform pg_temp.is_true('completed: no error: ' || pv::text, pv -> 'error' is null);
    perform pg_temp.eq('completed: 2 → 3 = 3 × 50', (pv #>> '{self,total}')::numeric, 150);
    perform pg_temp.eq('completed: saved stays 100', (select total_cost from public.usages where id = u2), 100);
  end;

  perform pg_temp.eq('saved sale line sources',
    (select (public.stock_record_sources(p_sale_item => si.id) #>> '{0,value}')::numeric
       from public.sale_items si where si.sale_id = s), 125);

  -- ===== change of a saved sale (is_new = false): 2,5 → 4 = 4 × 50; the saved sale stays =====
  pv := public.preview_stock_change('save_sale', jsonb_build_object('p_id', s, 'p_is_new', false,
    'p_date', '2026-12-07', 'p_client_id', null, 'p_buyer_name', '', 'p_amount_received', 0,
    'p_comment', '', 'p_lines', jsonb_build_array(jsonb_build_object('item_id', b, 'qty', '4', 'list_price', '40'))));
  perform pg_temp.is_true('sale change: no error: ' || pv::text, pv -> 'error' is null);
  perform pg_temp.eq('sale change: 4 × 50', (pv #>> '{self,total}')::numeric, 200);
  perform pg_temp.eq('sale change: saved cost stays', (select cost from public.sale_items where sale_id = s and cancelled_at is null), 125);
  perform pg_temp.eq('sale change: saved received stays', (select amount_received from public.sales where id = s), 400);
end $$;

select 'stage16: all checks passed' as result;

rollback;
