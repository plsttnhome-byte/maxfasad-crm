-- Stage 4 database checks: items, purchases, usages, recost_item (FIFO by date since migration 20261205140053), history.
-- Plan scenarios A, Z, S5, O5-1…4, D1, D5, D6 — outflow by usage (sales join in stage 5).
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000004a1', 'authenticated', 'authenticated', 'stage4-a@test.local'),
  ('00000000-0000-4000-8000-0000000004b2', 'authenticated', 'authenticated', 'stage4-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

/** Numeric equality with a readable failure. */
create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

/** Item cache: stock_qty / stock_value (and avg_cost when given). */
create function pg_temp.item_is(label text, p_item uuid, q numeric, v numeric, a numeric default null)
returns void language plpgsql as $$
declare it record;
begin
  select * into it from public.items where id = p_item;
  perform pg_temp.eq(label || ' qty', it.stock_qty, q);
  perform pg_temp.eq(label || ' value', it.stock_value, v);
  if a is not null then perform pg_temp.eq(label || ' avg', it.avg_cost, a); end if;
end $$;

create function pg_temp.usage_cost(p_id uuid) returns numeric
language sql as $$ select total_cost from public.usages where id = p_id $$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.item_is(text, uuid, numeric, numeric, numeric) to authenticated;
grant execute on function pg_temp.usage_cost(uuid) to authenticated;

-- ===================== user B: own item to attack later =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000004b2","role":"authenticated"}', true);

do $$
declare un uuid; it uuid; p uuid;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.items (name, unit_id) values ('Товар Б', un) returning id into it;
  p := public.save_purchase(null, date '2026-11-01', it, 5, 100, '');
  insert into t_ids values ('b_item', it), ('b_purchase', p);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000004a1","role":"authenticated"}', true);

do $$
declare
  un uuid; un2 uuid; c uuid; o1 uuid; o2 uuid; o3 uuid; o_arch uuid;
  it uuid; p1 uuid; p2 uuid; u1 uuid; u2 uuid; u3 uuid; n int; h record; s record; msg text;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into un2 from public.units where id <> un order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт складу') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт 1', 'Об''єкт 1', 100000) returning id into o1;
  insert into public.objects (client_id, address, name) values (c, 'Об''єкт 2', 'Об''єкт 2') returning id into o2;
  insert into public.objects (client_id, address, name) values (c, 'Об''єкт 3', 'Об''єкт 3') returning id into o3;
  insert into public.objects (client_id, address, name) values (c, 'Архівний', 'Архівний') returning id into o_arch;
  update public.objects set archived_at = now() where id = o_arch;
  insert into t_ids values ('unit', un), ('o1', o1), ('o2', o2), ('o3', o3);

  -- ============ A (usage instead of sale): 20 × 550 → used 3 → 3 → 2 ============
  insert into public.items (name, unit_id) values ('Штукатурка', un) returning id into it;
  insert into t_ids values ('item_a', it);
  p1 := public.save_purchase(null, date '2026-11-01', it, 20, 550, 'перша');
  perform pg_temp.item_is('A after purchase', it, 20, 11000, 550);
  perform pg_temp.eq('A purchase total', (select total from public.purchases where id = p1), 11000);
  u1 := public.save_usage(null, date '2026-11-03', o1, it, 3, '');
  perform pg_temp.eq('A usage cost', pg_temp.usage_cost(u1), 1650);
  perform pg_temp.item_is('A after usage', it, 17, 9350, 550);
  select * into s from public.v_object_summary where id = o1;
  perform pg_temp.eq('A object materials', s.materials_total, 1650);
  perform pg_temp.eq('A object cost', s.cost_total, 1650);
  perform pg_temp.eq('A expected profit', s.expected_profit, 98350);
  -- first costing of a new record is not a «change»
  select count(*) into n from public.operation_history where record_id = u1;
  perform pg_temp.eq('A no history for new usage', n, 0);

  perform public.save_usage(u1, date '2026-11-03', o1, it, 2, '');
  perform pg_temp.eq('A usage cost after 3→2', pg_temp.usage_cost(u1), 1100);
  perform pg_temp.item_is('A after 3→2', it, 18, 9900, 550);
  select * into s from public.v_object_summary where id = o1;
  perform pg_temp.eq('A expected profit after 3→2', s.expected_profit, 98900);
  select count(*) into n from public.operation_history where record_id = u1 and source = 'user'
    and (old_values->>'qty')::numeric = 3 and (new_values->>'qty')::numeric = 2;
  perform pg_temp.eq('A user history qty', n, 1);
  select count(*) into n from public.operation_history where record_id = u1 and source = 'recost'
    and (old_values->>'total_cost')::numeric = 1650 and (new_values->>'total_cost')::numeric = 1100;
  perform pg_temp.eq('A recost history cost', n, 1);

  -- expense + materials together in the object cost
  insert into public.expenses (date, amount, category_id, object_id)
    values (date '2026-11-04', 900, (select id from public.expense_categories order by sort limit 1), o1);
  select * into s from public.v_object_summary where id = o1;
  perform pg_temp.eq('A cost with expense', s.cost_total, 2000);
  perform pg_temp.eq('A profit with expense', s.expected_profit, 98000);
  perform pg_temp.eq('A expenses_total kept', s.expenses_total, 900);

  -- ============ Z: 3 × 100 + 3 × 101 → used 6 → 0 / 0,00, avg 100,50 kept ============
  insert into public.items (name, unit_id) values ('Z-товар', un) returning id into it;
  insert into t_ids values ('item_z', it);
  perform public.save_purchase(null, date '2026-11-01', it, 3, 100, '');
  perform public.save_purchase(null, date '2026-11-02', it, 3, 101, '');
  perform pg_temp.item_is('Z before', it, 6, 603, 100.5);
  u1 := public.save_usage(null, date '2026-11-03', o1, it, 6, '');
  perform pg_temp.eq('Z usage takes whole value', pg_temp.usage_cost(u1), 603);
  perform pg_temp.item_is('Z zero stock', it, 0, 0, 100.5);
  perform pg_temp.eq('Z last purchase price', (select last_purchase_price from public.items where id = it), 101);

  -- ============ S5: 10 × 10 → used 5 → 10 × 20 → usage 5 → 3 ============
  insert into public.items (name, unit_id) values ('S5-товар', un) returning id into it;
  insert into t_ids values ('item_s5', it);
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  u1 := public.save_usage(null, date '2026-11-02', o1, it, 5, '');
  perform public.save_purchase(null, date '2026-11-03', it, 10, 20, '');
  perform pg_temp.eq('S5 usage cost', pg_temp.usage_cost(u1), 50);
  perform pg_temp.item_is('S5 before edit', it, 15, 250, 16.6667);
  perform public.save_usage(u1, date '2026-11-02', o1, it, 3, '');
  perform pg_temp.eq('S5 usage 3', pg_temp.usage_cost(u1), 30);
  perform pg_temp.item_is('S5 after edit', it, 17, 270, 15.8824);

  -- ============ O5-1: edit the price of an old purchase after a later purchase and outflow ============
  insert into public.items (name, unit_id) values ('O5-1', un) returning id into it;
  insert into t_ids values ('item_o51', it);
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  u1 := public.save_usage(null, date '2026-11-10', o1, it, 5, '');
  -- FIFO: the usage takes the oldest batch (01.11, 10)
  perform pg_temp.eq('O5-1 usage before', pg_temp.usage_cost(u1), 50);
  perform pg_temp.item_is('O5-1 before', it, 15, 250);
  perform public.save_purchase(p1, date '2026-11-01', it, 10, 12, '');
  perform pg_temp.eq('O5-1 usage after', pg_temp.usage_cost(u1), 60);
  perform pg_temp.item_is('O5-1 after', it, 15, 260, 17.3333);
  select count(*) into n from public.operation_history where record_id = u1 and source = 'recost';
  perform pg_temp.eq('O5-1 recost logged on usage', n, 1);
  select count(*) into n from public.operation_history where record_id = p1 and source = 'user';
  perform pg_temp.eq('O5-1 purchase edit logged', n, 1);

  -- ============ O5-2: move an old purchase after the outflow ============
  insert into public.items (name, unit_id) values ('O5-2', un) returning id into it;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  u1 := public.save_usage(null, date '2026-11-10', o1, it, 5, '');
  perform public.save_purchase(p1, date '2026-11-12', it, 10, 10, '');
  perform pg_temp.eq('O5-2 usage only from 20s', pg_temp.usage_cost(u1), 100);
  perform pg_temp.item_is('O5-2 after', it, 15, 200);
  -- ============ O5-3: 10 × 10, 10 × 20, used 10 (FIFO: the first batch); then qty of the later purchase 10 → 5 ============
  -- ============ O5-3: 10 × 10, 10 × 20, used 10 → 150 / 10 / 150; then qty of the later purchase 10 → 5 ============
  insert into public.items (name, unit_id) values ('O5-3', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  p2 := public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  u1 := public.save_usage(null, date '2026-11-10', o1, it, 10, '');
  -- FIFO: all 10 from the first batch; the later batch stays in stock
  perform pg_temp.eq('O5-3 usage', pg_temp.usage_cost(u1), 100);
  perform pg_temp.item_is('O5-3 stock', it, 10, 200, 20);
  perform public.save_purchase(p2, date '2026-11-05', it, 5, 20, '');
  perform pg_temp.eq('O5-3 usage unchanged', pg_temp.usage_cost(u1), 100);
  perform pg_temp.item_is('O5-3 after', it, 5, 100, 20);

  -- ============ O5-4: move the usage before the later purchase ============
  insert into public.items (name, unit_id) values ('O5-4', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  u1 := public.save_usage(null, date '2026-11-10', o1, it, 10, '');
  perform public.save_usage(u1, date '2026-11-03', o1, it, 10, '');
  perform pg_temp.eq('O5-4 usage takes all 10s', pg_temp.usage_cost(u1), 100);
  perform pg_temp.item_is('O5-4 after', it, 10, 200, 20);

  -- ============ Same date: receipts first, then seq ============
  insert into public.items (name, unit_id) values ('Порядок', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  u1 := public.save_usage(null, date '2026-11-02', o1, it, 5, '');
  perform pg_temp.eq('order usage before same-day purchase', pg_temp.usage_cost(u1), 50);
  perform public.save_purchase(null, date '2026-11-02', it, 10, 20, '');  -- recorded later, same date
  perform pg_temp.eq('order: FIFO keeps the oldest batch', pg_temp.usage_cost(u1), 50);
  -- 12 > the first batch: possible only because the same-day purchase counts first (receipts first)
  perform public.save_usage(u1, date '2026-11-02', o1, it, 12, '');
  perform pg_temp.eq('order receipts first', pg_temp.usage_cost(u1), 140);  -- 10 × 10 + 2 × 20
  perform pg_temp.item_is('order stock', it, 8, 160);

  -- ============ Rounding: 3 × 33,3333 = 100,00; three single usages = 33,33 + 33,34 + 33,33 ============
  insert into public.items (name, unit_id) values ('Округлення', un) returning id into it;
  insert into t_ids values ('item_round', it);
  p1 := public.save_purchase(null, date '2026-11-01', it, 3, 33.3333, '');
  perform pg_temp.eq('round purchase total', (select total from public.purchases where id = p1), 100);
  u1 := public.save_usage(null, date '2026-11-02', o1, it, 1, '');
  u2 := public.save_usage(null, date '2026-11-03', o2, it, 1, '');
  u3 := public.save_usage(null, date '2026-11-04', o3, it, 1, '');
  perform pg_temp.eq('round u1', pg_temp.usage_cost(u1), 33.33);
  perform pg_temp.eq('round u2', pg_temp.usage_cost(u2), 33.34);
  perform pg_temp.eq('round u3 takes rest', pg_temp.usage_cost(u3), 33.33);
  perform pg_temp.item_is('round zero', it, 0, 0);
  -- fractional quantity
  insert into public.items (name, unit_id) values ('Дробове', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 2.5, 99.99, '');
  u1 := public.save_usage(null, date '2026-11-02', o1, it, 0.125, '');
  -- total 249,975 → 249,98; 0,125 × 249,98 / 2,5 = 12,499 → 12,50
  perform pg_temp.eq('fraction cost', pg_temp.usage_cost(u1), 12.50);
  perform pg_temp.item_is('fraction stock', it, 2.375, 237.48);

  -- ============ D1: cancel the first purchase → past shortage → rejected, nothing changes ============
  insert into public.items (name, unit_id) values ('D1', un) returning id into it;
  insert into t_ids values ('item_d1', it);
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 500, '');
  u1 := public.save_usage(null, date '2026-11-05', o1, it, 10, '');
  perform public.save_purchase(null, date '2026-11-10', it, 10, 700, '');
  begin
    perform public.cancel_purchase(p1, 'помилка');
    raise exception 'FAIL D1 cancel allowed';
  exception when check_violation then
    get stacked diagnostics msg = message_text;
    if msg not like 'Не вистачає товару «D1»: на 05.11.2026 було б 0%' then
      raise exception 'FAIL D1 message: %', msg;
    end if;
  end;
  if (select cancelled_at from public.purchases where id = p1) is not null then
    raise exception 'FAIL D1 purchase cancelled after error';
  end if;
  perform pg_temp.eq('D1 usage unchanged', pg_temp.usage_cost(u1), 5000);
  perform pg_temp.item_is('D1 stock unchanged', it, 10, 7000);
  select count(*) into n from public.operation_history where record_id in (p1, u1);
  perform pg_temp.eq('D1 no history after rollback', n, 0);

  -- ============ D5: price fixed before any outflow ============
  insert into public.items (name, unit_id) values ('D5', un) returning id into it;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 5000, '');
  perform public.save_purchase(p1, date '2026-11-01', it, 10, 500, '');
  perform pg_temp.item_is('D5', it, 10, 5000, 500);
  if (select used_after from public.v_stock_history where id = p1) then
    raise exception 'FAIL D5 used_after';
  end if;

  -- ============ D6: price fixed after an outflow → warning flag, allowed ============
  insert into public.items (name, unit_id) values ('D6', un) returning id into it;
  insert into t_ids values ('item_d6', it);
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 5000, '');
  u1 := public.save_usage(null, date '2026-11-02', o1, it, 2, '');
  if not (select used_after from public.v_stock_history where id = p1) then
    raise exception 'FAIL D6 used_after flag';
  end if;
  perform public.save_purchase(p1, date '2026-11-01', it, 10, 500, '');
  perform pg_temp.eq('D6 usage cost', pg_temp.usage_cost(u1), 1000);
  perform pg_temp.item_is('D6 stock', it, 8, 4000, 500);

  -- ============ Negative stock in the past: any step < 0 rolls back the whole operation ============
  insert into public.items (name, unit_id) values ('Мінус', un) returning id into it;
  insert into t_ids values ('item_neg', it);
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  u1 := public.save_usage(null, date '2026-11-05', o1, it, 10, '');
  -- a new earlier usage leaves too little for 05.11
  begin
    perform public.save_usage(null, date '2026-11-03', o2, it, 5, '');
    raise exception 'FAIL earlier usage allowed';
  exception when check_violation then null; end;
  select count(*) into n from public.usages where item_id = it;
  perform pg_temp.eq('negative: new usage rolled back', n, 1);
  -- lowering the purchase below what was used
  begin
    perform public.save_purchase(p1, date '2026-11-01', it, 8, 10, '');
    raise exception 'FAIL purchase below used allowed';
  exception when check_violation then null; end;
  perform pg_temp.eq('negative: purchase qty kept', (select qty from public.purchases where id = p1), 10);
  -- moving the purchase after the usage
  begin
    perform public.save_purchase(p1, date '2026-11-06', it, 10, 10, '');
    raise exception 'FAIL purchase moved after usage';
  exception when check_violation then null; end;
  -- moving the usage before the purchase
  begin
    perform public.save_usage(u1, date '2026-10-30', o1, it, 10, '');
    raise exception 'FAIL usage moved before purchase';
  exception when check_violation then null; end;
  -- raising the usage above stock
  begin
    perform public.save_usage(u1, date '2026-11-05', o1, it, 11, '');
    raise exception 'FAIL usage above stock';
  exception when check_violation then null; end;
  perform pg_temp.eq('negative: usage unchanged', pg_temp.usage_cost(u1), 100);
  perform pg_temp.item_is('negative: stock unchanged', it, 0, 0);
  select count(*) into n from public.operation_history where record_id in (p1, u1);
  perform pg_temp.eq('negative: no history', n, 0);

  -- ============ Cancel a usage → stock returns; cancelled record immutable ============
  perform public.cancel_usage(u1, 'помилка');
  perform pg_temp.item_is('cancel usage', it, 10, 100);
  select * into s from public.v_object_summary where id = o1;
  if exists (select 1 from public.usages where id = u1 and cancelled_at is null) then
    raise exception 'FAIL usage not cancelled';
  end if;
  begin
    perform public.save_usage(u1, date '2026-11-05', o1, it, 1, '');
    raise exception 'FAIL cancelled usage editable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.cancel_usage(u1, 'ще раз');
    raise exception 'FAIL double cancel';
  exception when insufficient_privilege then null; end;
  -- after cancelling, the same item can be recorded on the object again
  u2 := public.save_usage(null, date '2026-11-05', o1, it, 4, '');
  perform pg_temp.item_is('re-record after cancel', it, 6, 60);
  -- cancel purchase then stock cannot cover the usage → rejected
  begin
    perform public.cancel_purchase(p1, '');
    raise exception 'FAIL cancel purchase with usage';
  exception when check_violation then null; end;
  perform public.cancel_usage(u2, '');
  perform public.cancel_purchase(p1, 'тест');
  perform pg_temp.item_is('all cancelled', it, 0, 0, 10);
  begin
    perform public.save_purchase(p1, date '2026-11-01', it, 10, 10, '');
    raise exception 'FAIL cancelled purchase editable';
  exception when insufficient_privilege then null; end;

  -- ============ Change the item inside a record: both items recosted ============
  insert into public.items (name, unit_id) values ('Перенос-1', un) returning id into it;
  insert into public.items (name, unit_id) values ('Перенос-2', un) returning id into p2;
  p1 := public.save_purchase(null, date '2026-11-01', it, 4, 25, '');
  perform public.save_purchase(p1, date '2026-11-01', p2, 4, 25, '');
  perform pg_temp.item_is('moved from', it, 0, 0);
  perform pg_temp.item_is('moved to', p2, 4, 100);

  -- ============ Validation ============
  insert into public.items (name, unit_id) values ('Перевірки', un) returning id into it;
  insert into t_ids values ('item_v', it);
  begin perform public.save_purchase(null, date '2026-11-01', it, 0, 10, '');
    raise exception 'FAIL qty 0'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, date '2026-11-01', it, -1, 10, '');
    raise exception 'FAIL qty < 0'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, date '2026-11-01', it, 1.2345, 10, '');
    raise exception 'FAIL qty 4 decimals'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, date '2026-11-01', it, 1, 0, '');
    raise exception 'FAIL price 0'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, date '2026-11-01', it, 1, 1.23456, '');
    raise exception 'FAIL price 5 decimals'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, public.kyiv_today() + 1, it, 1, 10, '');
    raise exception 'FAIL future date'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, date '2019-12-31', it, 1, 10, '');
    raise exception 'FAIL date before 2020'; exception when check_violation then null; end;
  begin perform public.save_purchase(null, date '2026-11-01', gen_random_uuid(), 1, 10, '');
    raise exception 'FAIL missing item'; exception when foreign_key_violation then null; end;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  begin perform public.save_usage(null, date '2026-11-02', o_arch, it, 1, '');
    raise exception 'FAIL usage on archived object'; exception when foreign_key_violation then null; end;
  begin perform public.save_usage(null, date '2026-11-02', gen_random_uuid(), it, 1, '');
    raise exception 'FAIL usage on missing object'; exception when foreign_key_violation then null; end;
  u1 := public.save_usage(null, date '2026-11-02', o2, it, 1, '');
  -- since migration 20261205114543 a second record of the same item is allowed
  -- (checked in stage10_usages_several_records.sql)

  -- archived item: no new records, old ones stay editable.
  -- Since migration 20261204175549 an item is archived only at zero stock: write the rest off first.
  -- (since migration 20261205140053 the unit value of a write-off is entered by hand)
  perform public.save_stock_adjustment(it, date '2026-11-02', 'writeoff', 9, 10, '');
  update public.items set archived_at = now() where id = it;
  begin perform public.save_purchase(null, date '2026-11-01', it, 1, 10, '');
    raise exception 'FAIL purchase of archived item'; exception when foreign_key_violation then null; end;
  begin perform public.save_usage(null, date '2026-11-02', o3, it, 1, '');
    raise exception 'FAIL usage of archived item'; exception when foreign_key_violation then null; end;
  perform public.save_purchase(p1, date '2026-11-01', it, 10, 10, 'архівний');
  perform pg_temp.eq('archived item edit', pg_temp.usage_cost(u1), 10);
  perform pg_temp.eq('archived item edit saved',
    (select count(*) from public.purchases where id = p1 and comment = 'архівний'), 1);
  -- the whole rest was written off by hand: a new price would leave the difference nowhere → rejected
  begin perform public.save_purchase(p1, date '2026-11-01', it, 10, 11, 'архівний');
    raise exception 'FAIL price change after a manual write-off of the whole rest';
  exception when check_violation then
    if sqlerrm not like 'Списується весь залишок%' then raise exception 'FAIL message: %', sqlerrm; end if;
  end;
  -- archived name can be reused by a new item
  insert into public.items (name, unit_id) values ('Перевірки', un);
  begin
    insert into public.items (name, unit_id) values (' перевірки ', un);
    raise exception 'FAIL duplicate active name';
  exception when unique_violation then null; end;

  -- unit: fixed after the first record; hidden unit not allowed
  begin
    update public.items set unit_id = un2 where id = (select v from t_ids where k = 'item_a');
    raise exception 'FAIL unit changed after movement';
  exception when insufficient_privilege then null; end;
  insert into public.items (name, unit_id) values ('Без руху', un) returning id into it;
  update public.items set unit_id = un2 where id = it;
  update public.units set is_hidden = true where id = un2;
  begin
    insert into public.items (name, unit_id) values ('Схована одиниця', un2);
    raise exception 'FAIL hidden unit';
  exception when foreign_key_violation then null; end;
  update public.units set is_hidden = false where id = un2;

  -- direct writes are closed
  begin insert into public.purchases (date, item_id, qty, unit_cost, total) values (date '2026-11-01', it, 1, 1, 1);
    raise exception 'FAIL direct purchase insert'; exception when insufficient_privilege then null; end;
  begin update public.purchases set qty = 1 where id = p1;
    raise exception 'FAIL direct purchase update'; exception when insufficient_privilege then null; end;
  begin insert into public.usages (date, object_id, item_id, qty) values (date '2026-11-01', o1, it, 1);
    raise exception 'FAIL direct usage insert'; exception when insufficient_privilege then null; end;
  begin update public.usages set total_cost = 0 where id = u1;
    raise exception 'FAIL direct usage update'; exception when insufficient_privilege then null; end;
  begin update public.items set stock_qty = 1000 where id = it;
    raise exception 'FAIL stock_qty writable'; exception when insufficient_privilege then null; end;
  begin update public.items set avg_cost = 1 where id = it;
    raise exception 'FAIL avg_cost writable'; exception when insufficient_privilege then null; end;
  begin perform public.recost_item(it);
    raise exception 'FAIL recost_item callable'; exception when insufficient_privilege then null; end;
  begin delete from public.items where id = it;
    raise exception 'FAIL item delete'; exception when insufficient_privilege then null; end;

  -- history view
  select count(*) into n from public.v_stock_history where item_id = (select v from t_ids where k = 'item_a');
  perform pg_temp.eq('history rows for A', n, 2);
  select * into h from public.v_stock_history where id = (select id from public.usages where item_id = (select v from t_ids where k = 'item_a'));
  if h.kind <> 'usage' or h.amount <> 1100 or h.object_address <> 'Об''єкт 1' or h.unit_cost <> 550 then
    raise exception 'FAIL history usage row % % % %', h.kind, h.amount, h.object_address, h.unit_cost;
  end if;

  -- foreign data
  begin perform public.save_purchase(null, date '2026-11-01', (select v from t_ids where k = 'b_item'), 1, 1, '');
    raise exception 'FAIL purchase of foreign item'; exception when foreign_key_violation then null; end;
  begin perform public.cancel_purchase((select v from t_ids where k = 'b_purchase'), '');
    raise exception 'FAIL cancel foreign purchase'; exception when foreign_key_violation then null; end;
  begin perform public.save_purchase((select v from t_ids where k = 'b_purchase'), date '2026-11-01', it, 1, 1, '');
    raise exception 'FAIL edit foreign purchase'; exception when foreign_key_violation then null; end;
  select count(*) into n from public.items where id = (select v from t_ids where k = 'b_item');
  perform pg_temp.eq('foreign item invisible', n, 0);
end $$;

-- ===================== user B: own data untouched, A invisible =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000004b2","role":"authenticated"}', true);
do $$
begin
  perform pg_temp.item_is('B item', (select v from t_ids where k = 'b_item'), 5, 500);
  if (select count(*) from public.items) <> 1 or (select count(*) from public.purchases) <> 1
     or (select count(*) from public.usages) <> 0 or (select count(*) from public.v_stock_history) <> 1 then
    raise exception 'FAIL B sees foreign stock';
  end if;
  begin perform public.save_usage(null, date '2026-11-02', (select v from t_ids where k = 'o1'),
      (select v from t_ids where k = 'b_item'), 1, '');
    raise exception 'FAIL usage on foreign object'; exception when foreign_key_violation then null; end;
end $$;
reset role;

-- ===================== cache = full recost from zero =====================
do $$
declare
  before_items jsonb; after_items jsonb; before_usages jsonb; after_usages jsonb; r record;
begin
  select jsonb_agg(jsonb_build_array(id, stock_qty, stock_value, avg_cost, last_purchase_price) order by id)
    into before_items from public.items;
  select jsonb_agg(jsonb_build_array(id, total_cost) order by id) into before_usages
    from public.usages where cancelled_at is null;
  -- wipe the cache (stock and costs), keep only the records
  update public.items set stock_qty = 0, stock_value = 0;
  update public.usages set total_cost = null where cancelled_at is null;
  for r in select id from public.items order by id loop
    perform public.recost_item(r.id);
  end loop;
  select jsonb_agg(jsonb_build_array(id, stock_qty, stock_value, avg_cost, last_purchase_price) order by id)
    into after_items from public.items;
  select jsonb_agg(jsonb_build_array(id, total_cost) order by id) into after_usages
    from public.usages where cancelled_at is null;
  if before_items is distinct from after_items then
    raise exception 'FAIL item cache differs from full recost';
  end if;
  if before_usages is distinct from after_usages then
    raise exception 'FAIL usage costs differ from full recost';
  end if;
end $$;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin perform 1 from public.items; raise exception 'FAIL anon reads items';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.purchases; raise exception 'FAIL anon reads purchases';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.usages; raise exception 'FAIL anon reads usages';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.v_stock_history; raise exception 'FAIL anon reads stock history';
  exception when insufficient_privilege then null; end;
  begin perform public.save_purchase(null, current_date, gen_random_uuid(), 1, 1, '');
    raise exception 'FAIL anon saves purchase';
  exception when insufficient_privilege then null; end;
  begin perform public.save_usage(null, current_date, gen_random_uuid(), gen_random_uuid(), 1, '');
    raise exception 'FAIL anon saves usage';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===================== privilege matrix =====================
do $$
declare t text;
begin
  foreach t in array array['items', 'purchases', 'usages'] loop
    if has_table_privilege('anon', 'public.' || t, 'select') then
      raise exception 'FAIL anon select on %', t;
    end if;
    if has_table_privilege('authenticated', 'public.' || t, 'delete') then
      raise exception 'FAIL delete on %', t;
    end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'FAIL % without RLS', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.purchases', 'insert')
     or has_table_privilege('authenticated', 'public.usages', 'insert')
     or has_column_privilege('authenticated', 'public.purchases', 'qty', 'update')
     or has_column_privilege('authenticated', 'public.usages', 'total_cost', 'update')
     or has_column_privilege('authenticated', 'public.items', 'stock_qty', 'update')
     or has_column_privilege('authenticated', 'public.items', 'stock_value', 'insert')
     or has_column_privilege('authenticated', 'public.items', 'avg_cost', 'update')
     or has_column_privilege('authenticated', 'public.items', 'owner_id', 'update') then
    raise exception 'FAIL stock privileges';
  end if;
  if has_function_privilege('authenticated', 'public.recost_item(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.stock_check_item(uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'public.save_purchase(uuid, date, uuid, numeric, numeric, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.cancel_usage(uuid, text)', 'execute') then
    raise exception 'FAIL function privileges';
  end if;
  if not exists (select 1 from pg_class where relname = 'v_stock_history' and 'security_invoker=true' = any (reloptions))
     or not exists (select 1 from pg_class where relname = 'v_object_summary' and 'security_invoker=true' = any (reloptions)) then
    raise exception 'FAIL views without security_invoker';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and p.proname in ('recost_item', 'save_purchase', 'cancel_purchase', 'save_usage', 'cancel_usage', 'stock_check_item')
      and not ('search_path=""' = any (p.proconfig))
  ) then
    raise exception 'FAIL security definer without fixed search_path';
  end if;
end $$;

select 'stage4: all checks passed' as result;

rollback;
