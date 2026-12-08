-- Write-off with an earlier date (migration 20261207090000; «count» removed by 20261207150000): it is a
-- loss of its month, FIFO and later costs are rebuilt, the stock is never negative at any date,
-- nothing is written off twice; edits and cancels of other records rebuild it. Dates relative to
-- today (Kyiv). One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000014a1', 'authenticated', 'authenticated', 'stage14-a@test.local');

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

create function pg_temp.fails(label text, stmt text, pattern text) returns void
language plpgsql as $$
declare msg text;
begin
  begin
    execute stmt;
  exception when others then
    msg := sqlerrm;
  end;
  if msg is null then
    raise exception 'FAIL %: no error', label;
  end if;
  if msg not like pattern then
    raise exception 'FAIL % message: %', label, msg;
  end if;
end $$;

/** Stock of an item: quantity, value, the cache equals the batches, the balance to the kopeck. */
create function pg_temp.stock_is(label text, p_item uuid, q numeric, v numeric) returns void
language plpgsql as $$
declare it record; bal numeric;
begin
  select * into it from public.items where id = p_item;
  perform pg_temp.eq(label || ' qty', it.stock_qty, q);
  perform pg_temp.eq(label || ' value', it.stock_value, v);
  perform pg_temp.eq(label || ' cache = batches qty',
    (select coalesce(sum(remaining_qty), 0) from public.stock_layers where item_id = p_item), q);
  perform pg_temp.eq(label || ' cache = batches value',
    (select coalesce(sum(remaining_value), 0) from public.stock_layers where item_id = p_item), v);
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
       - it.stock_value
    into bal;
  perform pg_temp.eq(label || ' balance', bal, 0);
  perform pg_temp.eq(label || ' no negative batch',
    (select count(*) from public.stock_layers
     where item_id = p_item and (remaining_qty < 0 or remaining_value < 0)), 0);
end $$;

/** An adjustment: signed difference and value. */
create function pg_temp.adj_is(label text, p_id uuid, q numeric, v numeric) returns void
language plpgsql as $$
begin
  perform pg_temp.eq(label || ' qty', (select qty from public.stock_adjustments where id = p_id), q);
  perform pg_temp.eq(label || ' value', (select total_cost from public.stock_adjustments where id = p_id), v);
end $$;

/** Balance and cache only (for steps whose kopecks are spread by a hand price). */
create function pg_temp.balanced(label text, p_item uuid) returns void
language plpgsql as $$
begin
  perform pg_temp.stock_is(label, p_item,
    (select stock_qty from public.items where id = p_item),
    (select stock_value from public.items where id = p_item));
end $$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.balanced(text, uuid) to authenticated;
grant execute on function pg_temp.fails(text, text, text) to authenticated;
grant execute on function pg_temp.stock_is(text, uuid, numeric, numeric) to authenticated;
grant execute on function pg_temp.adj_is(text, uuid, numeric, numeric) to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000014a1","role":"authenticated"}', true);

do $$
declare
  td date := public.kyiv_today();
  un uuid; c uuid; o uuid; ob uuid; oc uuid;
  t uuid; t3 uuid; t4 uuid;
  p1 uuid; p2 uuid; u uuid; w uuid; w2 uuid; uc uuid; w3 uuid;
  q1 uuid; q2 uuid; u4 uuid; w4 uuid;
  r record; pv jsonb; n int; fp numeric;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'А', 'А', 100000) returning id into o;
  insert into public.objects (client_id, address, name, price) values (c, 'Б', 'Б', 100000) returning id into ob;
  insert into public.objects (client_id, address, name, price) values (c, 'Завершений', 'Завершений', 1000)
    returning id into oc;

  -- ============ forgotten purchase and an earlier write-off ============
  -- 10 × 20 (−2 days); today: usage 3 → 7 in stock
  insert into public.items (name, unit_id) values ('Пінопласт', un) returning id into t;
  p1 := public.save_purchase(null, td - 2, t, 10, 20, '');
  u := public.save_usage(null, td, o, t, 3, '');
  perform pg_temp.stock_is('start', t, 7, 140);
  -- forgotten purchase (−1 day), 2 × 25: stock grows, money spent on its own date
  p2 := public.save_purchase(null, td - 1, t, 2, 25, '');
  perform pg_temp.stock_is('forgotten purchase', t, 9, 190);
  perform pg_temp.eq('the purchase is money spent on its own date',
    (select money_out from public.v_operations where kind = 'purchase' and id = p2 and date = td - 1), 50);
  perform pg_temp.eq('usage keeps its cost (oldest batch)', (select total_cost from public.usages where id = u), 60);

  -- 2 spoiled yesterday: an earlier write-off is allowed; the preview lists other records only
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', t, 'p_date', td - 1, 'p_reason', 'writeoff', 'p_qty', 2, 'p_unit_cost', null,
    'p_comment', '', 'p_id', null));
  if pv ? 'error' then raise exception 'FAIL earlier write-off preview %', pv ->> 'error'; end if;
  -- the earlier write-off takes 2 of the oldest batch: today's usage still fits into it → no change
  perform pg_temp.eq('preview: no other record changes', jsonb_array_length(pv -> 'changes'), 0);
  w := public.save_stock_adjustment(t, td - 1, 'writeoff', 2, null, 'зіпсувались');
  perform pg_temp.adj_is('write-off: FIFO 2 × 20 from the oldest purchase', w, -2, 40);
  perform pg_temp.eq('write-off takes the oldest batch',
    (select count(*) from public.stock_allocations a join public.stock_layers l on l.id = a.layer_id
     where a.adjustment_id = w and l.purchase_id = p1), 1);
  perform pg_temp.stock_is('after the write-off', t, 7, 150);
  select * into r from public.v_operations where id = w;
  perform pg_temp.eq('write-off: loss 40', r.profit, -40);
  perform pg_temp.eq('write-off: no money', r.money_in + r.money_out, 0);
  perform pg_temp.eq('write-off: on its own date', (r.date = td - 1)::int, 1);

  -- larger than the stock at its date: refused with the date
  perform pg_temp.fails('too large earlier write-off',
    format('select public.save_stock_adjustment(%L, %L::date, %L, 11, null, %L)', t, td - 1, 'writeoff', ''),
    'Не вистачає товару «Пінопласт»%');
  -- before any stock existed: refused with the date
  perform pg_temp.fails('earlier write-off before the first purchase',
    format('select public.save_stock_adjustment(%L, %L::date, %L, 1, null, %L)', t, td - 3, 'writeoff', ''),
    'Не вистачає товару «Пінопласт»: на %');
  -- a later record would go negative: refused, nothing changed
  perform pg_temp.fails('write-off leaving too little for today''s usage',
    format('select public.save_stock_adjustment(%L, %L::date, %L, 8, null, %L)', t, td - 2, 'writeoff', ''),
    'Не вистачає товару «Пінопласт»%');
  perform pg_temp.stock_is('refused changed nothing', t, 7, 150);

  -- today's write-off
  w2 := public.save_stock_adjustment(t, td, 'writeoff', 1, null, '');
  perform pg_temp.stock_is('a write-off today lowers the stock', t, 6, 130);
  perform public.cancel_stock_adjustment(w2, 'тест');
  perform pg_temp.stock_is('cancelled write-off', t, 7, 150);

  -- change and cancel the earlier write-off (item and date stay)
  perform public.save_stock_adjustment(t, td - 1, 'writeoff', 1, null, 'зіпсувалась одна', w);
  perform pg_temp.adj_is('write-off 1', w, -1, 20);
  perform pg_temp.stock_is('after the change', t, 8, 170);
  perform pg_temp.fails('write-off date fixed',
    format('select public.save_stock_adjustment(%L, %L::date, %L, 1, null, %L, %L)', t, td - 2, 'writeoff', '', w),
    '%');
  perform public.cancel_stock_adjustment(w, 'знайшли');
  perform pg_temp.stock_is('after the cancel', t, 9, 190);
  perform pg_temp.eq('cancelled write-off: no loss',
    (select coalesce(sum(profit), 0) from public.v_operations
     where kind = 'adjustment' and item_id = t and cancelled_at is null), 0);
  perform pg_temp.eq('usage cost unchanged by write-offs', (select total_cost from public.usages where id = u), 60);

  -- ============ an earlier write-off moves a completed object's usage to the next batch ============
  insert into public.items (name, unit_id) values ('Сітка', un) returning id into t3;
  perform public.save_purchase(null, td - 3, t3, 2, 10, '');
  perform public.save_purchase(null, td - 2, t3, 10, 20, '');
  uc := public.save_usage(null, td - 1, oc, t3, 2, '');
  perform pg_temp.eq('completed usage: 2 × 10', (select total_cost from public.usages where id = uc), 20);
  perform public.complete_object(oc);
  select final_profit into fp from public.objects where id = oc;
  pv := public.preview_stock_change('save_stock_adjustment', jsonb_build_object(
    'p_item_id', t3, 'p_date', td - 3, 'p_reason', 'writeoff', 'p_qty', 2, 'p_unit_cost', null,
    'p_comment', '', 'p_id', null));
  select count(*) into n from jsonb_array_elements(pv -> 'changes') e
    where e ->> 'id' = uc::text and (e ->> 'old')::numeric = 20 and (e ->> 'new')::numeric = 40
      and (e ->> 'completed')::boolean;
  perform pg_temp.eq('preview: completed usage 20 → 40', n, 1);
  w3 := public.save_stock_adjustment(t3, td - 3, 'writeoff', 2, null, '');
  perform pg_temp.adj_is('earlier write-off takes the 10 batch', w3, -2, 20);
  perform pg_temp.eq('completed usage now 2 × 20', (select total_cost from public.usages where id = uc), 40);
  perform pg_temp.eq('final profit fixed', (select final_profit from public.objects where id = oc), fp);
  perform pg_temp.eq('correction = 20 − 40',
    (select coalesce(sum(profit), 0) from public.v_operations where kind = 'correction' and object_id = oc), -20);
  perform pg_temp.stock_is('item 3', t3, 8, 160);
  select count(*) into n from public.operation_history
    where table_name = 'usages' and record_id = uc and source = 'recost';
  perform pg_temp.eq('cost change in history', (n >= 1)::int, 1);

  -- ============ edits and cancels of other records rebuild the write-off ============
  insert into public.items (name, unit_id) values ('Лист', un) returning id into t4;
  q1 := public.save_purchase(null, td - 2, t4, 2, 20, '');
  q2 := public.save_purchase(null, td - 1, t4, 10, 30, '');
  w4 := public.save_stock_adjustment(t4, td, 'writeoff', 3, null, '');
  -- FIFO: 2 × 20 + 1 × 30
  perform pg_temp.adj_is('sheets: write-off 2 × 20 + 1 × 30', w4, -3, 70);
  perform pg_temp.stock_is('sheets: 9', t4, 9, 270);
  -- a usage entered later with an earlier date takes the oldest batch first
  u4 := public.save_usage(null, td - 1, o, t4, 2, '');
  perform pg_temp.eq('sheets: usage 2 × 20', (select total_cost from public.usages where id = u4), 40);
  perform pg_temp.adj_is('sheets: write-off now 3 × 30', w4, -3, 90);
  perform pg_temp.stock_is('sheets: 7', t4, 7, 210);
  -- edit the first purchase's price: both records follow
  perform public.save_purchase(q1, td - 2, t4, 2, 25, '');
  perform pg_temp.eq('sheets: usage 2 × 25', (select total_cost from public.usages where id = u4), 50);
  perform pg_temp.adj_is('sheets: write-off unchanged 3 × 30', w4, -3, 90);
  -- cancel the usage: the write-off takes the oldest batch again
  perform public.cancel_usage(u4, 'помилка');
  perform pg_temp.adj_is('sheets: write-off 2 × 25 + 1 × 30', w4, -3, 80);
  perform pg_temp.stock_is('sheets: 9 again', t4, 9, 270);
  -- every batch is a purchase
  perform pg_temp.eq('only purchase batches',
    (select count(*) from public.stock_layers where purchase_id is null), 0);
end $$;

select 'stage14: all checks passed' as result;

rollback;
