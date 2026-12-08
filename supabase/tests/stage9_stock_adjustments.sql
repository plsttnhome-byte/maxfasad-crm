-- Stock adjustments, deleting an item without history, archive only at zero stock.
-- Migration 20261204175549, adjustment rules updated by 20261206120000 (one «writeoff» action,
-- FIFO price by default); «count» removed by 20261207150000. One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000009a1', 'authenticated', 'authenticated', 'stage9-a@test.local'),
  ('00000000-0000-4000-8000-0000000009b2', 'authenticated', 'authenticated', 'stage9-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

create function pg_temp.item_is(label text, p_item uuid, q numeric, v numeric, a numeric default null)
returns void language plpgsql as $$
declare it record;
begin
  select * into it from public.items where id = p_item;
  perform pg_temp.eq(label || ' qty', it.stock_qty, q);
  perform pg_temp.eq(label || ' value', it.stock_value, v);
  if a is not null then perform pg_temp.eq(label || ' avg', it.avg_cost, a); end if;
end $$;

/** The statement must fail with a message LIKE pattern (and change nothing — its subtransaction rolls back). */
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

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.item_is(text, uuid, numeric, numeric, numeric) to authenticated;
grant execute on function pg_temp.fails(text, text, text) to authenticated;

-- ===================== user B: an item and an adjustment to attack later =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009b2","role":"authenticated"}', true);

do $$
declare un uuid; it uuid; a uuid;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.items (name, unit_id) values ('Товар Б', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 5, 100, '');
  a := public.save_stock_adjustment(it, date '2026-11-02', 'writeoff', 1, 100, '');
  insert into t_ids values ('b_item', it), ('b_adj', a);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009a1","role":"authenticated"}', true);

do $$
declare
  un uuid; un2 uuid; c uuid; o uuid; oc uuid;
  x uuid; y uuid; q uuid; z uuid; e uuid; h uuid;
  p uuid; u uuid; uq uuid; a1 uuid; a2 uuid; a3 uuid; a4 uuid;
  r record; n int; fp numeric;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into un2 from public.units where id <> un order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт', 'Об''єкт', 100000)
    returning id into o;
  insert into public.objects (client_id, address, name, price) values (c, 'Завершений', 'Завершений', 1000)
    returning id into oc;

  -- ============ 1. delete_item ============
  insert into public.items (name, unit_id) values ('Новий без історії', un) returning id into z;
  perform public.delete_item(z);
  select count(*) into n from public.items where id = z;
  perform pg_temp.eq('1 deleted', n, 0);

  insert into public.items (name, unit_id) values ('Скасована закупівля', un) returning id into h;
  p := public.save_purchase(null, date '2026-11-01', h, 1, 10, '');
  perform public.cancel_purchase(p, 'помилка');
  perform pg_temp.fails('1 cancelled purchase blocks delete',
    format('select public.delete_item(%L)', h), 'Товар має історію операцій%');

  insert into public.items (name, unit_id) values ('Лише в кошторисі', un) returning id into e;
  insert into public.estimate_lines (object_id, section, item_id, qty, price) values (o, 'material', e, 1, 1);
  perform pg_temp.fails('1 estimate line blocks delete',
    format('select public.delete_item(%L)', e), 'Товар має історію операцій%');

  perform pg_temp.fails('1 other owner item',
    format('select public.delete_item(%L)', (select v from t_ids where k = 'b_item')), 'Товар не знайдено%');
  perform pg_temp.fails('1 direct delete still forbidden',
    format('delete from public.items where id = %L', e), '%');
  select count(*) into n from public.items where id = e;
  perform pg_temp.eq('1 direct delete kept the item', n, 1);

  -- ============ 2. adjustments (FIFO, unit value entered by hand) ============
  -- 10 × 100 (01.11) + 10 × 130 (02.11); usage 4 (03.11) takes the oldest batch: 4 × 100 = 400
  insert into public.items (name, unit_id) values ('Клей', un) returning id into x;
  perform public.save_purchase(null, date '2026-11-01', x, 10, 100, '');
  perform public.save_purchase(null, date '2026-11-02', x, 10, 130, '');
  u := public.save_usage(null, date '2026-11-03', o, x, 4, '');
  perform pg_temp.eq('2 usage cost', (select total_cost from public.usages where id = u), 400);
  perform pg_temp.item_is('2 start', x, 16, 1900, 118.75);

  -- write-off 2 at 130 (entered by hand) = 260. FIFO takes 2 × 100 = 200; the difference 60 lowers the rest
  -- (6 × 100 = 600 → 4 left 400 and 10 × 130 = 1 300, by value: −14,12 and −45,88)
  a1 := public.save_stock_adjustment(x, date '2026-11-05', 'writeoff', 2, 130, 'тріснули');
  perform pg_temp.item_is('2 write-off', x, 14, 1640, 117.1429);
  select * into r from public.stock_adjustments where id = a1;
  perform pg_temp.eq('2 write-off qty sign', r.qty, -2);
  perform pg_temp.eq('2 write-off value = entered', r.total_cost, 260);
  perform pg_temp.eq('2 write-off unit value kept', r.unit_cost, 130);
  perform pg_temp.eq('2 revaluation total',
    (select sum(amount) from public.stock_revaluations where adjustment_id = a1), -60);
  perform pg_temp.eq('2 revaluation by value (first batch)',
    (select rv.amount from public.stock_revaluations rv join public.stock_layers l on l.id = rv.layer_id
     where rv.adjustment_id = a1 and l.date = date '2026-11-01'), -14.12);
  select * into r from public.v_operations where kind = 'adjustment' and id = a1;
  perform pg_temp.eq('2 write-off money in', r.money_in, 0);
  perform pg_temp.eq('2 write-off money out', r.money_out, 0);
  perform pg_temp.eq('2 write-off profit = loss', r.profit, -260);
  perform pg_temp.eq('2 write-off stock adjust', r.stock_adjust, -260);
  if r.title <> 'writeoff' then raise exception 'FAIL 2 title %', r.title; end if;
  select * into r from public.v_stock_history where id = a1;
  if r.kind <> 'adjustment' or r.reason <> 'writeoff' or r.is_inflow or not r.price_manual then
    raise exception 'FAIL 2 stock history row % % %', r.kind, r.reason, r.is_inflow;
  end if;
  perform pg_temp.eq('2 stock history qty abs', r.qty, 2);
  perform pg_temp.eq('2 stock history amount', r.amount, 260);

  -- «Перерахунок» removed from the CRM (migration 20261207150000): a new count is refused
  perform pg_temp.fails('2 count refused',
    format('select public.save_stock_adjustment(%L, public.kyiv_today(), %L, 14, 1, %L)', x, 'count', ''),
    'Виберіть причину%');
  -- an earlier write-off is allowed (migration 20261207090000), but never before the stock existed
  perform pg_temp.fails('2 write-off before the first purchase',
    format('select public.save_stock_adjustment(%L, date %L, %L, 1, 1, %L)', x, '2026-10-31', 'writeoff', ''),
    'Не вистачає товару «Клей»: на 31.10.2026%');
  perform pg_temp.fails('2 negative stock',
    format('select public.save_stock_adjustment(%L, date %L, %L, 20, 1, %L)', x, '2026-11-08', 'writeoff', ''),
    'Не вистачає товару «Клей»%');
  perform pg_temp.fails('2 bad reason',
    format('select public.save_stock_adjustment(%L, date %L, %L, 1, 1, %L)', x, '2026-11-08', 'gift', ''),
    'Виберіть причину%');
  perform pg_temp.fails('2 future date',
    format('select public.save_stock_adjustment(%L, public.kyiv_today() + 1, %L, 1, 1, %L)', x, 'writeoff', ''),
    'Дата має бути%');
  perform pg_temp.fails('2 negative unit value',
    format('select public.save_stock_adjustment(%L, date %L, %L, 1, -1, %L)', x, '2026-11-08', 'writeoff', ''),
    'Вкажіть вартість одиниці%');
  perform pg_temp.fails('2 more than the stock value',
    format('select public.save_stock_adjustment(%L, date %L, %L, 1, 2000, %L)', x, '2026-11-08', 'writeoff', ''),
    'Сума списання «Клей» (08.11.2026) більша за вартість товару на складі — 1640,00 грн%');
  perform pg_temp.fails('2 whole rest at another value',
    format('select public.save_stock_adjustment(%L, date %L, %L, 14, 100, %L)', x, '2026-11-08', 'writeoff', ''),
    'Списується весь залишок «Клей» (08.11.2026): сума має дорівнювати вартості на складі — 1640,00 грн%');
  perform pg_temp.item_is('2 after rejected', x, 14, 1640, 117.1429);

  -- lost 1 at 100 (entered): FIFO takes the last unit of the first batch; the difference goes to the rest
  a4 := public.save_stock_adjustment(x, date '2026-11-08', 'writeoff', 1, 100, '');
  perform pg_temp.item_is('2 second write-off', x, 13, 1540, 118.4615);

  -- every batch stays non-negative; the cache equals the batches
  perform pg_temp.eq('2 no negative batch',
    (select count(*) from public.stock_layers where item_id = x and (remaining_value < 0 or remaining_qty < 0)), 0);
  perform pg_temp.eq('2 cache = batches',
    (select sum(remaining_value) from public.stock_layers where item_id = x), 1540);

  -- old usage keeps its cost; no correction rows
  perform pg_temp.eq('2 usage cost unchanged', (select total_cost from public.usages where id = u), 400);

  -- balance to the kopeck: purchases = usage + write-offs + stock
  perform pg_temp.eq('2 balance', 2300, 400 + 260 + 100 + 1540);

  -- cancel: reason required; the batches are rebuilt; the second write-off keeps its hand price
  perform pg_temp.fails('2 cancel without reason',
    format('select public.cancel_stock_adjustment(%L, %L)', a1, '  '), 'Вкажіть причину скасування%');
  perform public.cancel_stock_adjustment(a1, 'помилково списали');
  -- 2 300 − 400 − 100 = 1 800
  perform pg_temp.item_is('2 after cancel', x, 15, 1800, 120);
  select count(*) into n from public.operation_history
    where table_name = 'stock_adjustments' and record_id = a1 and action = 'cancel';
  perform pg_temp.eq('2 cancel history', n, 1);
  perform pg_temp.eq('2 cancelled has no batches or revaluation',
    (select count(*) from public.stock_allocations where adjustment_id = a1)
    + (select count(*) from public.stock_revaluations where adjustment_id = a1), 0);
  perform pg_temp.eq('2 hand price kept after cancel',
    (select total_cost from public.stock_adjustments where id = a4), 100);
  perform pg_temp.fails('2 cancel twice',
    format('select public.cancel_stock_adjustment(%L, %L)', a1, 'ще раз'), 'Скасований запис змінити не можна%');
  perform pg_temp.fails('2 other owner adjustment',
    format('select public.cancel_stock_adjustment(%L, %L)', (select v from t_ids where k = 'b_adj'), 'х'),
    'Списання не знайдено%');
  perform pg_temp.fails('2 direct insert forbidden',
    format('insert into public.stock_adjustments (date, item_id, reason, qty) values (date %L, %L, %L, -1)',
      '2026-11-08', x, 'writeoff'), '%');
  perform pg_temp.fails('2 batches read-only',
    format('delete from public.stock_layers where item_id = %L', x), '%');

  -- finance: adjustments never move money; only write-offs (active) are a loss
  select coalesce(sum(money_in), 0) + coalesce(sum(money_out), 0) into fp
    from public.v_operations where kind = 'adjustment';
  perform pg_temp.eq('2 no money', fp, 0);
  select coalesce(sum(profit), 0) into fp
    from public.v_operations where kind = 'adjustment' and cancelled_at is null and item_id = x;
  perform pg_temp.eq('2 loss = write-off only (shortage is not a loss)', fp, -100);

  -- ============ 3. no stock without a purchase: no surplus, write-off of nothing refused ============
  insert into public.items (name, unit_id) values ('Без закупівель', un) returning id into y;
  perform pg_temp.fails('3 write-off without stock',
    format('select public.save_stock_adjustment(%L, public.kyiv_today(), %L, 5, 40, %L)', y, 'writeoff', ''),
    'Не вистачає товару%');
  perform pg_temp.fails('3 count refused (no surplus)',
    format('select public.save_stock_adjustment(%L, public.kyiv_today(), %L, 5, 40, %L)', y, 'count', ''),
    'Виберіть причину%');
  perform pg_temp.item_is('3 still empty', y, 0, 0);
  perform pg_temp.eq('3 no batches without a purchase',
    (select count(*) from public.stock_layers where item_id = y), 0);
  perform pg_temp.eq('3 every batch is a purchase',
    (select count(*) from public.stock_layers where purchase_id is null), 0);
  perform public.save_purchase(null, date '2026-11-01', y, 1, 10, '');
  perform pg_temp.fails('3 unit fixed',
    format('update public.items set unit_id = %L where id = %L', un2, y), 'Одиницю не можна змінити%');

  -- ============ 4. archive only at zero stock ============
  perform pg_temp.fails('4 archive with stock',
    format('update public.items set archived_at = now() where id = %L', x),
    'Не можна перенести в архів: на складі ще 15%');
  insert into public.items (name, unit_id) values ('Сітка', un) returning id into q;
  perform public.save_purchase(null, date '2026-11-01', q, 2, 50, '');
  uq := public.save_usage(null, date '2026-11-02', o, q, 2, '');
  update public.items set archived_at = now() where id = q;
  perform pg_temp.fails('4 cancel would give stock to an archived item',
    format('select public.cancel_usage(%L, %L)', uq, 'х'), 'Товар «Сітка» в архіві%');
  if (select cancelled_at from public.usages where id = uq) is not null then
    raise exception 'FAIL 4 usage cancelled';
  end if;
  perform pg_temp.fails('4 no adjustment for archived',
    format('select public.save_stock_adjustment(%L, public.kyiv_today(), %L, 1, 1, %L)', q, 'writeoff', ''),
    'Товар не знайдено або він в архіві%');
  update public.items set archived_at = null where id = q;   -- restore
  update public.items set archived_at = now() where id = q;
  insert into public.items (name, unit_id) values (' сітка ', un);
  perform pg_temp.fails('4 restore with active namesake',
    format('update public.items set archived_at = null where id = %L', q), 'Вже є активний товар «Сітка»%');

  -- ============ 5. completed object: profit fixed, adjustments later change nothing ============
  insert into public.items (name, unit_id) values ('Фарба', un) returning id into z;
  perform public.save_purchase(null, date '2026-11-01', z, 10, 20, '');
  perform public.save_usage(null, date '2026-11-02', oc, z, 3, '');
  perform public.complete_object(oc);
  select final_profit into fp from public.objects where id = oc;
  perform public.save_stock_adjustment(z, public.kyiv_today(), 'writeoff', 2, 20, '');
  perform pg_temp.eq('5 final profit unchanged', (select final_profit from public.objects where id = oc), fp);
  select count(*) into n from public.v_operations where kind = 'correction' and object_id = oc;
  perform pg_temp.eq('5 no corrections', n, 0);
end $$;

select 'stage9: all checks passed' as result;

rollback;
