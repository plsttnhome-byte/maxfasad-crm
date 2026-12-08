-- FIFO with fixed allocations (migration 20261205140053): back dates, preview, purchase fix,
-- completed objects, money, the date rule and the balance. One transaction, always rolled back.
-- Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000011a1', 'authenticated', 'authenticated', 'stage11-a@test.local'),
  ('00000000-0000-4000-8000-0000000011b2', 'authenticated', 'authenticated', 'stage11-b@test.local');

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

create function pg_temp.cost(p_id uuid) returns numeric
language sql as $$ select total_cost from public.usages where id = p_id $$;

/** Balance of one item: purchases + surplus = usages + sales + adjustments out + stock value. */
create function pg_temp.balance(p_item uuid) returns numeric
language sql as $$
  select coalesce((select sum(round(p.qty * p.unit_cost, 2)) from public.purchases p
                   where p.item_id = p_item and p.cancelled_at is null), 0)
       + coalesce((select sum(a.total_cost) from public.stock_adjustments a
                   where a.item_id = p_item and a.cancelled_at is null and a.qty > 0), 0)
       - coalesce((select sum(u.total_cost) from public.usages u
                   where u.item_id = p_item and u.cancelled_at is null), 0)
       - coalesce((select sum(si.cost) from public.sale_items si join public.sales s on s.id = si.sale_id
                   where si.item_id = p_item and si.cancelled_at is null and s.cancelled_at is null), 0)
       - coalesce((select sum(a.total_cost) from public.stock_adjustments a
                   where a.item_id = p_item and a.cancelled_at is null and a.qty < 0), 0)
       - (select stock_value from public.items where id = p_item)
$$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.cost(uuid) to authenticated;
grant execute on function pg_temp.balance(uuid) to authenticated;

set local role authenticated;

-- ===================== user B: one usage that A must never see in a preview =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000011b2","role":"authenticated"}', true);
do $$
declare un uuid; c uuid; o uuid; it uuid;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.clients (name) values ('Б') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Б', 'Б', 100) returning id into o;
  insert into public.items (name, unit_id) values ('Товар Б', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 5, 10, '');
  perform public.save_usage(null, date '2026-11-02', o, it, 1, '');
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000011a1","role":"authenticated"}', true);
do $$
declare
  un uuid; c uuid; o uuid; oc uuid; it uuid; p1 uuid; p2 uuid; uc uuid; u0 uuid; u1 uuid; s uuid;
  pv jsonb; n int; fp numeric;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Активний', 'Активний', 100000)
    returning id into o;
  insert into public.objects (client_id, address, name, price) values (c, 'Завершений', 'Завершений', 1000)
    returning id into oc;
  insert into public.items (name, unit_id) values ('Фарба', un) returning id into it;

  -- 10 × 100 (01.11), 10 × 150 (05.11)
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 100, '');
  p2 := public.save_purchase(null, date '2026-11-05', it, 10, 150, '');

  -- completed object: 1 on 02.11 → 100; final profit 900
  uc := public.save_usage(null, date '2026-11-02', oc, it, 1, '');
  perform pg_temp.eq('completed usage', pg_temp.cost(uc), 100);
  perform public.complete_object(oc);
  select final_profit into fp from public.objects where id = oc;
  perform pg_temp.eq('final profit', fp, 900);

  -- U1 on 10.11, 8: FIFO from the first batch (9 left) → 800
  u1 := public.save_usage(null, date '2026-11-10', o, it, 8, 'U1');
  perform pg_temp.eq('U1', pg_temp.cost(u1), 800);

  -- ============ preview: a new usage dated today changes nothing else ============
  pv := public.preview_stock_change('save_usage', jsonb_build_object(
    'p_id', null, 'p_date', public.kyiv_today(), 'p_object_id', o, 'p_item_id', it, 'p_qty', 1, 'p_comment', ''));
  perform pg_temp.eq('today: no changes', jsonb_array_length(pv -> 'changes'), 0);
  if pv ? 'error' then raise exception 'FAIL today preview error %', pv ->> 'error'; end if;

  -- ============ back date: U0 on 03.11, 4 → U0 takes 4 × 100; U1 moves: 5 × 100 + 3 × 150 = 950 ============
  pv := public.preview_stock_change('save_usage', jsonb_build_object(
    'p_id', null, 'p_date', '2026-11-03', 'p_object_id', o, 'p_item_id', it, 'p_qty', 4, 'p_comment', 'U0'));
  if pv ? 'error' then raise exception 'FAIL back date preview error %', pv ->> 'error'; end if;
  perform pg_temp.eq('back date: one other record changes', jsonb_array_length(pv -> 'changes'), 1);
  perform pg_temp.eq('back date: old', (pv -> 'changes' -> 0 ->> 'old')::numeric, 800);
  perform pg_temp.eq('back date: new', (pv -> 'changes' -> 0 ->> 'new')::numeric, 950);
  if pv -> 'changes' -> 0 ->> 'id' <> u1::text or pv -> 'changes' -> 0 ->> 'target' <> 'Активний' then
    raise exception 'FAIL back date preview row %', pv -> 'changes' -> 0;
  end if;
  -- the preview saved nothing
  perform pg_temp.eq('preview saved nothing: usages', (select count(*) from public.usages where item_id = it), 2);
  perform pg_temp.eq('preview saved nothing: U1', pg_temp.cost(u1), 800);
  perform pg_temp.eq('preview saved nothing: stock', (select stock_qty from public.items where id = it), 11);

  u0 := public.save_usage(null, date '2026-11-03', o, it, 4, 'U0');
  perform pg_temp.eq('U0', pg_temp.cost(u0), 400);
  perform pg_temp.eq('U1 after back date', pg_temp.cost(u1), 950);
  -- rule: no record takes a batch dated after it
  select count(*) into n
    from public.stock_allocations a join public.stock_layers l on l.id = a.layer_id
    left join public.usages u on u.id = a.usage_id
    where a.item_id = it and l.date > u.date;
  perform pg_temp.eq('no batch after its record', n, 0);
  perform pg_temp.eq('balance after back date', pg_temp.balance(it), 0);

  -- ============ preview of an edit: the record itself is not listed ============
  pv := public.preview_stock_change('save_usage', jsonb_build_object(
    'p_id', u1, 'p_date', '2026-11-10', 'p_object_id', o, 'p_item_id', it, 'p_qty', 9, 'p_comment', 'U1'));
  perform pg_temp.eq('self not listed', jsonb_array_length(pv -> 'changes'), 0);

  -- ============ preview of an impossible change: error, nothing saved ============
  pv := public.preview_stock_change('save_usage', jsonb_build_object(
    'p_id', u1, 'p_date', '2026-11-10', 'p_object_id', o, 'p_item_id', it, 'p_qty', 100, 'p_comment', 'U1'));
  if coalesce(pv ->> 'error', '') not like 'Не вистачає товару «Фарба»%' then
    raise exception 'FAIL preview error %', pv;
  end if;
  perform pg_temp.eq('error preview saved nothing', pg_temp.cost(u1), 950);
  begin
    perform public.preview_stock_change('delete_item', jsonb_build_object('p_id', it));
    raise exception 'FAIL unknown function accepted';
  exception when invalid_parameter_value then null;
  end;

  -- ============ fix of a wrong purchase price: 100 → 110 ============
  -- preview: completed (100 → 110), U0 (400 → 440), U1 (5 × 110 + 3 × 150 = 1 000)
  pv := public.preview_stock_change('save_purchase', jsonb_build_object(
    'p_id', p1, 'p_date', '2026-11-01', 'p_item_id', it, 'p_qty', 10, 'p_unit_cost', 110, 'p_comment', ''));
  perform pg_temp.eq('price fix: three records', jsonb_array_length(pv -> 'changes'), 3);
  select count(*) into n from jsonb_array_elements(pv -> 'changes') e
    where (e ->> 'completed')::boolean and (e ->> 'old')::numeric = 100 and (e ->> 'new')::numeric = 110;
  perform pg_temp.eq('price fix: completed object flagged', n, 1);
  -- other owner's records never appear
  select count(*) into n from jsonb_array_elements(pv -> 'changes') e where e ->> 'item' = 'Товар Б';
  perform pg_temp.eq('price fix: no foreign rows', n, 0);

  perform public.save_purchase(p1, date '2026-11-01', it, 10, 110, '');
  perform pg_temp.eq('completed after fix', pg_temp.cost(uc), 110);
  perform pg_temp.eq('U0 after fix', pg_temp.cost(u0), 440);
  perform pg_temp.eq('U1 after fix', pg_temp.cost(u1), 1000);
  -- completed object: final_* fixed; the difference is a correction (old − new = −10)
  perform pg_temp.eq('final profit unchanged', (select final_profit from public.objects where id = oc), 900);
  select coalesce(sum(profit), 0), count(*) into fp, n
    from public.v_operations where kind = 'correction' and object_id = oc;
  perform pg_temp.eq('one correction row', n, 1);
  perform pg_temp.eq('correction = −10', fp, -10);
  -- money: the fixed purchase stays one money row on its own date, no new movement
  select count(*), coalesce(sum(money_out), 0) into n, fp
    from public.v_operations where kind = 'purchase' and id = p1;
  perform pg_temp.eq('purchase still one row', n, 1);
  perform pg_temp.eq('purchase money = fixed total', fp, 1100);
  perform pg_temp.eq('purchase money on its date',
    (select count(*) from public.v_operations where kind = 'purchase' and id = p1 and date = date '2026-11-01'), 1);
  perform pg_temp.eq('balance after price fix', pg_temp.balance(it), 0);

  -- ============ sale and its cancellation ============
  -- stock: P1 0 left (1 + 4 + 5), P2 7 → sale 2 on 12.11 = 2 × 150
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-12', null, '', 400, '',
    jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 2, 'list_price', 200)));
  perform pg_temp.eq('sale cost', (select cost from public.sale_items where sale_id = s), 300);
  perform public.cancel_sale(s, 'помилка');
  perform pg_temp.eq('sale cancel: stock back', (select stock_qty from public.items where id = it), 7);
  perform pg_temp.eq('sale cancel: no allocations',
    (select count(*) from public.stock_allocations a join public.sale_items si on si.id = a.sale_item_id
     where si.sale_id = s), 0);

  -- ============ cancel the back-dated usage → U1 returns to the first batch ============
  pv := public.preview_stock_change('cancel_usage', jsonb_build_object('p_id', u0, 'p_reason', 'помилка'));
  perform pg_temp.eq('cancel preview: U1 changes', jsonb_array_length(pv -> 'changes'), 1);
  perform public.cancel_usage(u0, 'помилка');
  perform pg_temp.eq('U1 after cancel', pg_temp.cost(u1), 880);   -- 8 × 110
  perform pg_temp.eq('balance at the end', pg_temp.balance(it), 0);
  perform pg_temp.eq('cache = batches',
    (select stock_value from public.items where id = it)
    - (select sum(remaining_value) from public.stock_layers where item_id = it), 0);
end $$;

-- ===================== anonymous: no access =====================
reset role;
set local role anon;
do $$
begin
  begin perform public.preview_stock_change('save_usage', '{}'::jsonb);
    raise exception 'FAIL anon preview'; exception when insufficient_privilege then null; end;
end $$;

reset role;
do $$
begin
  if has_function_privilege('authenticated', 'public.recost_item(uuid)', 'execute') then
    raise exception 'FAIL recost_item is internal';
  end if;
  if has_table_privilege('authenticated', 'public.stock_layers', 'insert')
     or has_table_privilege('authenticated', 'public.stock_allocations', 'update') then
    raise exception 'FAIL batches must be read-only';
  end if;
end $$;

select 'stage11: all checks passed' as result;

rollback;
