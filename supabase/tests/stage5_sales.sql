-- Stage 5 database checks: sales, revenue split, sale lines in recost_item, edit, cancel, history.
-- Plan scenarios A, B, O5-1…4, D1, D6 with sales; approved decisions of 26.11.2026.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000006a1', 'authenticated', 'authenticated', 'stage5-a@test.local'),
  ('00000000-0000-4000-8000-0000000006b2', 'authenticated', 'authenticated', 'stage5-b@test.local');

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

/** One line {item, qty, price}. */
create function pg_temp.ln(p_item uuid, p_qty numeric, p_price numeric) returns jsonb
language sql as $$ select jsonb_build_object('item_id', p_item, 'qty', p_qty, 'list_price', p_price) $$;

/** Active lines of a sale: Σ revenue, Σ cost. */
create function pg_temp.sale_sum(p_sale uuid, out revenue numeric, out cost numeric)
language sql as $$
  select coalesce(sum(revenue), 0), coalesce(sum(cost), 0)
  from public.sale_items where sale_id = p_sale and cancelled_at is null
$$;

create function pg_temp.line(p_sale uuid, p_item uuid) returns public.sale_items
language sql as $$
  select * from public.sale_items where sale_id = p_sale and item_id = p_item and cancelled_at is null
$$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.item_is(text, uuid, numeric, numeric, numeric) to authenticated;
grant execute on function pg_temp.ln(uuid, numeric, numeric) to authenticated;
grant execute on function pg_temp.sale_sum(uuid) to authenticated;
grant execute on function pg_temp.line(uuid, uuid) to authenticated;

-- ===================== user B: own item and sale to attack later =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000006b2","role":"authenticated"}', true);

do $$
declare un uuid; it uuid; c uuid; s uuid := gen_random_uuid();
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.items (name, unit_id) values ('Товар Б', un) returning id into it;
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  perform public.save_purchase(null, date '2026-11-01', it, 5, 100, '');
  perform public.save_sale(s, true, date '2026-11-02', null, '', 150, '', jsonb_build_array(pg_temp.ln(it, 1, 150)));
  insert into t_ids values ('b_item', it), ('b_client', c), ('b_sale', s);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000006a1","role":"authenticated"}', true);

do $$
declare
  un uuid; un2 uuid; c uuid; c_arch uuid; o uuid;
  a uuid; b uuid; it uuid; it2 uuid; p1 uuid; p2 uuid; s uuid; s2 uuid; n int; rec record; msg text;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into un2 from public.units where id <> un order by sort, name limit 1;
  insert into public.clients (name) values ('Покупець') returning id into c;
  insert into public.clients (name) values ('Архівний') returning id into c_arch;
  update public.clients set archived_at = now() where id = c_arch;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт', 'Об''єкт', 100000) returning id into o;
  insert into t_ids values ('client', c);

  -- ============ A: 20 × 550 → sale 5 × 750 → used 3 → usage 3 → 2 ============
  insert into public.items (name, unit_id) values ('Штукатурка', un) returning id into a;
  insert into t_ids values ('item_a', a);
  perform public.save_purchase(null, date '2026-11-01', a, 20, 550, '');
  perform pg_temp.item_is('A start', a, 20, 11000);
  s := gen_random_uuid();
  insert into t_ids values ('sale_a', s);
  perform public.save_sale(s, true, date '2026-11-02', null, '', 3750, '', jsonb_build_array(pg_temp.ln(a, 5, 750)));
  perform pg_temp.item_is('A after sale', a, 15, 8250);
  select * into rec from pg_temp.sale_sum(s);
  perform pg_temp.eq('A revenue', rec.revenue, 3750);
  perform pg_temp.eq('A cost', rec.cost, 2750);
  perform pg_temp.eq('A profit', rec.revenue - rec.cost, 1000);
  perform pg_temp.eq('A margin ‰', round((rec.revenue - rec.cost) / rec.revenue * 1000), 267);
  perform pg_temp.eq('A list_total', (select list_total from public.sales where id = s), 3750);
  perform public.save_usage(null, date '2026-11-03', o, a, 3, '');
  perform pg_temp.item_is('A after usage', a, 12, 6600);
  perform pg_temp.eq('A object materials', (select materials_total from public.v_object_summary where id = o), 1650);
  perform public.save_usage((select id from public.usages where item_id = a), date '2026-11-03', o, a, 2, '');
  perform pg_temp.item_is('A usage 3 → 2', a, 13, 7150);
  perform pg_temp.eq('A object after 3 → 2', (select materials_total from public.v_object_summary where id = o), 1100);
  -- a sale never touches an object
  perform pg_temp.eq('A object cost has no sale', (select cost_total from public.v_object_summary where id = o), 1100);
  -- no history for the first costing / split of a new sale
  select count(*) into n from public.operation_history where record_id in (select id from public.sale_items where sale_id = s);
  perform pg_temp.eq('A no history for new lines', n, 0);

  -- ============ B: 3 750 + 800 = 4 550, received 4 400 → 3 626,37 + 773,63; cost 3 390; profit 1 010 ============
  insert into public.items (name, unit_id) values ('Клей', un) returning id into it;
  insert into public.items (name, unit_id) values ('Сітка', un) returning id into it2;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 534, '');   -- 5 × 534 = 2 670
  perform public.save_purchase(null, date '2026-11-01', it2, 10, 720, '');  -- 1 × 720 = 720
  s := gen_random_uuid();
  insert into t_ids values ('sale_b', s);
  perform public.save_sale(s, true, date '2026-11-04', c, '', 4400, '',
    jsonb_build_array(pg_temp.ln(it, 5, 750), pg_temp.ln(it2, 1, 800)));
  perform pg_temp.eq('B line 1', (pg_temp.line(s, it)).revenue, 3626.37);
  perform pg_temp.eq('B line 2', (pg_temp.line(s, it2)).revenue, 773.63);
  perform pg_temp.eq('B list_total', (select list_total from public.sales where id = s), 4550);
  select * into rec from pg_temp.sale_sum(s);
  perform pg_temp.eq('B Σ revenue = received', rec.revenue, 4400);
  perform pg_temp.eq('B cost', rec.cost, 3390);
  perform pg_temp.eq('B profit', rec.revenue - rec.cost, 1010);
  perform pg_temp.eq('B margin ‰', round((rec.revenue - rec.cost) / rec.revenue * 1000), 230);

  -- ============ split rules ============
  insert into public.items (name, unit_id) values ('Подарунок', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 100, 1, '');
  -- list total 0 → proportional to qty; ties → earlier line gets the kopeck
  s := gen_random_uuid();
  insert into public.items (name, unit_id) values ('Подарунок 2', un) returning id into it2;
  perform public.save_purchase(null, date '2026-11-01', it2, 100, 1, '');
  insert into public.items (name, unit_id) values ('Подарунок 3', un) returning id into b;
  perform public.save_purchase(null, date '2026-11-01', b, 100, 1, '');
  perform public.save_sale(s, true, date '2026-11-05', null, '', 100.01, '',
    jsonb_build_array(pg_temp.ln(it, 1, 0), pg_temp.ln(it2, 1, 0), pg_temp.ln(b, 1, 0)));
  perform pg_temp.eq('ties line 1', (pg_temp.line(s, it)).revenue, 33.34);
  perform pg_temp.eq('ties line 2', (pg_temp.line(s, it2)).revenue, 33.34);
  perform pg_temp.eq('ties line 3', (pg_temp.line(s, b)).revenue, 33.33);
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-05', null, '', 100, '',
    jsonb_build_array(pg_temp.ln(it, 1, 0), pg_temp.ln(it2, 3, 0)));
  perform pg_temp.eq('by qty 1', (pg_temp.line(s, it)).revenue, 25);
  perform pg_temp.eq('by qty 3', (pg_temp.line(s, it2)).revenue, 75);
  -- received 0: no revenue, profit = −cost
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-05', null, '', 0, 'безкоштовно', jsonb_build_array(pg_temp.ln(it, 2, 10)));
  select * into rec from pg_temp.sale_sum(s);
  perform pg_temp.eq('received 0 revenue', rec.revenue, 0);
  perform pg_temp.eq('received 0 cost', rec.cost, 2);
  -- received above list: revenue = received
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-05', null, 'Роздріб', 120, '',
    jsonb_build_array(pg_temp.ln(it, 1, 50), pg_temp.ln(it2, 1, 50)));
  perform pg_temp.eq('above list Σ', (pg_temp.sale_sum(s)).revenue, 120);
  perform pg_temp.eq('above list each', (pg_temp.line(s, it)).revenue, 60);
  perform pg_temp.eq('above list list_total', (select list_total from public.sales where id = s), 100);
  -- fractional quantity and price
  insert into public.items (name, unit_id) values ('Дробове', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 2.5, 99.99, '');   -- 249,98
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-05', null, '', 18.81, '', jsonb_build_array(pg_temp.ln(it, 0.125, 150.5)));
  perform pg_temp.eq('fraction list_amount', (pg_temp.line(s, it)).list_amount, 18.81);   -- 18,8125 → 18,81
  perform pg_temp.eq('fraction cost', (pg_temp.line(s, it)).cost, 12.50);                 -- 0,125 × 249,98 / 2,5
  perform pg_temp.item_is('fraction stock', it, 2.375, 237.48);

  -- ============ O5-1: old purchase price changes after a later purchase and a sale ============
  insert into public.items (name, unit_id) values ('O5-1', un) returning id into it;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-10', null, '', 500, '', jsonb_build_array(pg_temp.ln(it, 5, 100)));
  perform pg_temp.eq('O5-1 cost before', (pg_temp.line(s, it)).cost, 50);  -- FIFO: the oldest batch
  perform public.save_purchase(p1, date '2026-11-01', it, 10, 12, '');
  perform pg_temp.eq('O5-1 cost after', (pg_temp.line(s, it)).cost, 60);
  perform pg_temp.item_is('O5-1 stock', it, 15, 260, 17.3333);
  select count(*) into n from public.operation_history
    where record_id = (pg_temp.line(s, it)).id and source = 'recost'
      and (old_values->>'cost')::numeric = 50 and (new_values->>'cost')::numeric = 60;
  perform pg_temp.eq('O5-1 recost history', n, 1);
  -- revenue untouched by a cost change
  perform pg_temp.eq('O5-1 revenue', (pg_temp.line(s, it)).revenue, 500);

  -- ============ O5-2: move the old purchase after the sale ============
  insert into public.items (name, unit_id) values ('O5-2', un) returning id into it;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-10', null, '', 500, '', jsonb_build_array(pg_temp.ln(it, 5, 100)));
  perform public.save_purchase(p1, date '2026-11-12', it, 10, 10, '');
  perform pg_temp.eq('O5-2 cost', (pg_temp.line(s, it)).cost, 100);
  perform pg_temp.item_is('O5-2 stock', it, 15, 200);

  -- ============ O5-3: sale cost 100 (FIFO), stock 10 / 200; then the later purchase 10 → 5 ============
  insert into public.items (name, unit_id) values ('O5-3', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  p2 := public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-10', null, '', 1000, '', jsonb_build_array(pg_temp.ln(it, 10, 100)));
  perform pg_temp.eq('O5-3 cost', (pg_temp.line(s, it)).cost, 100);  -- FIFO: the first batch
  perform pg_temp.item_is('O5-3 stock', it, 10, 200, 20);
  perform public.save_purchase(p2, date '2026-11-05', it, 5, 20, '');
  perform pg_temp.eq('O5-3 cost after', (pg_temp.line(s, it)).cost, 100);
  perform pg_temp.item_is('O5-3 stock after', it, 5, 100);

  -- ============ O5-4: move the sale before the later purchase ============
  insert into public.items (name, unit_id) values ('O5-4', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-05', it, 10, 20, '');
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-10', null, '', 1000, '', jsonb_build_array(pg_temp.ln(it, 10, 100)));
  perform public.save_sale(s, false, date '2026-11-03', null, '', 1000, '', jsonb_build_array(pg_temp.ln(it, 10, 100)));
  perform pg_temp.eq('O5-4 cost', (pg_temp.line(s, it)).cost, 100);
  perform pg_temp.item_is('O5-4 stock', it, 10, 200, 20);

  -- ============ D1: cancel the purchase a sale relied on → rejected, nothing changes ============
  insert into public.items (name, unit_id) values ('D1', un) returning id into it;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 500, '');
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-05', null, '', 6000, '', jsonb_build_array(pg_temp.ln(it, 10, 600)));
  perform public.save_purchase(null, date '2026-11-10', it, 10, 700, '');
  begin
    perform public.cancel_purchase(p1, '');
    raise exception 'FAIL D1 accepted';
  exception when check_violation then
    get stacked diagnostics msg = message_text;
    if msg not like 'Не вистачає товару «D1»: на 05.11.2026 було б 0%' then raise exception 'FAIL D1 message %', msg; end if;
  end;
  if (select cancelled_at from public.purchases where id = p1) is not null then raise exception 'FAIL D1 purchase cancelled'; end if;
  perform pg_temp.eq('D1 sale cost', (pg_temp.line(s, it)).cost, 5000);
  perform pg_temp.item_is('D1 stock', it, 10, 7000);

  -- ============ D6: price fixed after a sale → warning flag, allowed ============
  insert into public.items (name, unit_id) values ('D6', un) returning id into it;
  p1 := public.save_purchase(null, date '2026-11-01', it, 10, 5000, '');
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-02', null, '', 12000, '', jsonb_build_array(pg_temp.ln(it, 2, 6000)));
  if not (select used_after from public.v_stock_history where id = p1) then raise exception 'FAIL D6 used_after'; end if;
  perform public.save_purchase(p1, date '2026-11-01', it, 10, 500, '');
  perform pg_temp.eq('D6 sale cost', (pg_temp.line(s, it)).cost, 1000);
  perform pg_temp.item_is('D6 stock', it, 8, 4000, 500);

  -- ============ editing: qty, price, received, date, lines ============
  insert into public.items (name, unit_id) values ('Ред-1', un) returning id into it;
  insert into public.items (name, unit_id) values ('Ред-2', un) returning id into it2;
  perform public.save_purchase(null, date '2026-11-01', it, 10, 10, '');
  perform public.save_purchase(null, date '2026-11-01', it2, 10, 20, '');
  s := gen_random_uuid();
  insert into t_ids values ('sale_edit', s);
  perform public.save_sale(s, true, date '2026-11-06', c, '', 300, '', jsonb_build_array(pg_temp.ln(it, 2, 50), pg_temp.ln(it2, 4, 50)));
  perform pg_temp.item_is('edit start 1', it, 8, 80);
  perform pg_temp.item_is('edit start 2', it2, 6, 120);
  -- qty 2 → 5: stock and cost follow
  perform public.save_sale(s, false, date '2026-11-06', c, '', 300, '', jsonb_build_array(pg_temp.ln(it, 5, 50), pg_temp.ln(it2, 4, 50)));
  perform pg_temp.item_is('edit qty', it, 5, 50);
  perform pg_temp.eq('edit qty cost', (pg_temp.line(s, it)).cost, 50);
  perform pg_temp.eq('edit Σ revenue', (pg_temp.sale_sum(s)).revenue, 300);
  -- price and received change: split follows (5 × 40 = 200, 4 × 50 = 200 → 175 + 175)
  perform public.save_sale(s, false, date '2026-11-06', c, '', 350, '', jsonb_build_array(pg_temp.ln(it, 5, 40), pg_temp.ln(it2, 4, 50)));
  perform pg_temp.eq('edit price line 1', (pg_temp.line(s, it)).revenue, 175);
  perform pg_temp.eq('edit price list_total', (select list_total from public.sales where id = s), 400);
  -- remove line 2: kept as removed, goods back, not counted
  perform public.save_sale(s, false, date '2026-11-06', c, '', 200, '', jsonb_build_array(pg_temp.ln(it, 5, 40)));
  select count(*) into n from public.sale_items where sale_id = s and item_id = it2 and cancelled_at is not null
    and cancel_reason = 'Прибрано під час зміни продажу';
  perform pg_temp.eq('removed line kept', n, 1);
  perform pg_temp.item_is('removed line goods back', it2, 10, 200);
  perform pg_temp.eq('removed line not in revenue', (pg_temp.sale_sum(s)).revenue, 200);
  perform pg_temp.eq('removed line not in list_total', (select list_total from public.sales where id = s), 200);
  select count(*) into n from public.operation_history h join public.sale_items si on si.id = h.record_id
    where si.sale_id = s and si.item_id = it2 and h.action = 'cancel';
  perform pg_temp.eq('removed line history', n, 1);
  -- add the same item again: a new line
  perform public.save_sale(s, false, date '2026-11-06', c, '', 300, '', jsonb_build_array(pg_temp.ln(it, 5, 40), pg_temp.ln(it2, 1, 100)));
  select count(*) into n from public.sale_items where sale_id = s and item_id = it2;
  perform pg_temp.eq('re-added lines', n, 2);
  perform pg_temp.item_is('re-added stock', it2, 9, 180);
  perform pg_temp.eq('re-added Σ revenue', (pg_temp.sale_sum(s)).revenue, 300);
  -- change the item of a line (remove it2, add another)
  insert into public.items (name, unit_id) values ('Ред-3', un) returning id into b;
  perform public.save_purchase(null, date '2026-11-01', b, 10, 30, '');
  perform public.save_sale(s, false, date '2026-11-06', c, '', 300, '', jsonb_build_array(pg_temp.ln(it, 5, 40), pg_temp.ln(b, 1, 100)));
  perform pg_temp.item_is('item swap old', it2, 10, 200);
  perform pg_temp.item_is('item swap new', b, 9, 270);
  -- buyer change: client → typed name → nobody
  perform public.save_sale(s, false, date '2026-11-06', null, 'Іван', 300, '', jsonb_build_array(pg_temp.ln(it, 5, 40), pg_temp.ln(b, 1, 100)));
  perform public.save_sale(s, false, date '2026-11-06', null, '', 300, '', jsonb_build_array(pg_temp.ln(it, 5, 40), pg_temp.ln(b, 1, 100)));
  if (select client_id is not null or buyer_name <> '' from public.sales where id = s) then raise exception 'FAIL buyer change'; end if;
  -- move the sale before its purchases → shortage, whole call rolled back
  begin
    perform public.save_sale(s, false, date '2026-10-30', null, '', 300, '', jsonb_build_array(pg_temp.ln(it, 5, 40), pg_temp.ln(b, 1, 100)));
    raise exception 'FAIL sale moved before purchase';
  exception when check_violation then null; end;
  if (select date from public.sales where id = s) <> date '2026-11-06' then raise exception 'FAIL date changed after error'; end if;
  -- no lines → rejected
  begin
    perform public.save_sale(s, false, date '2026-11-06', null, '', 300, '', '[]'::jsonb);
    raise exception 'FAIL empty edit';
  exception when check_violation then null; end;
  -- history of the header
  select count(*) into n from public.operation_history where record_id = s and table_name = 'sales';
  if n < 3 then raise exception 'FAIL header history %', n; end if;

  -- ============ cancel ============
  perform public.cancel_sale(s, 'помилка');
  perform pg_temp.item_is('cancel goods back 1', it, 10, 100);
  perform pg_temp.item_is('cancel goods back 2', b, 10, 300);
  select count(*) into n from public.sale_items where sale_id = s and cancelled_at is null;
  perform pg_temp.eq('cancel lines', n, 0);
  begin
    perform public.save_sale(s, false, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL cancelled sale editable';
  exception when insufficient_privilege then null; end;
  begin
    perform public.cancel_sale(s, 'ще раз');
    raise exception 'FAIL double cancel';
  exception when insufficient_privilege then null; end;
  -- cancelled sale shows as cancelled in stock history
  select count(*) into n from public.v_stock_history where sale_id = s and cancelled_at is null;
  perform pg_temp.eq('history: cancelled sale rows', n, 0);

  -- ============ shortage on a new sale (today and in the past) ============
  insert into public.items (name, unit_id) values ('Мало', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-05', it, 3, 10, '');
  s := gen_random_uuid();
  begin
    perform public.save_sale(s, true, public.kyiv_today(), null, '', 50, '', jsonb_build_array(pg_temp.ln(it, 5, 10)));
    raise exception 'FAIL shortage today';
  exception when check_violation then null; end;
  begin
    perform public.save_sale(s, true, date '2026-11-04', null, '', 10, '', jsonb_build_array(pg_temp.ln(it, 1, 10)));
    raise exception 'FAIL shortage in the past';
  exception when check_violation then null; end;
  if exists (select 1 from public.sales where id = s) then raise exception 'FAIL shortage left a sale'; end if;
  perform pg_temp.item_is('shortage stock unchanged', it, 3, 30);

  -- ============ idempotent create ============
  s := gen_random_uuid();
  perform public.save_sale(s, true, date '2026-11-06', c, '', 20, 'раз', jsonb_build_array(pg_temp.ln(it, 1, 20)));
  perform public.save_sale(s, true, date '2026-11-06', c, '', 20, 'раз', jsonb_build_array(pg_temp.ln(it, 1, 20)));
  perform public.save_sale(s, true, date '2026-11-06', c, '', 20.00, 'раз', jsonb_build_array(pg_temp.ln(it, 1.000, 20.0000)));
  select count(*) into n from public.sale_items where sale_id = s;
  perform pg_temp.eq('repeat: one line', n, 1);
  perform pg_temp.item_is('repeat: one write-off', it, 2, 20);
  select count(*) into n from public.operation_history where record_id = s;
  perform pg_temp.eq('repeat: no history', n, 0);
  begin
    perform public.save_sale(s, true, date '2026-11-06', c, '', 25, 'раз', jsonb_build_array(pg_temp.ln(it, 1, 20)));
    raise exception 'FAIL repeat with other data accepted';
  exception when unique_violation then null; end;
  perform pg_temp.eq('repeat: not overwritten', (select amount_received from public.sales where id = s), 20);
  -- the foreign sale id cannot be taken over
  begin
    perform public.save_sale((select v from t_ids where k = 'b_sale'), true, date '2026-11-02', null, '', 150, '',
      jsonb_build_array(pg_temp.ln(it, 1, 150)));
    raise exception 'FAIL foreign id reused';
  exception when unique_violation then null; end;
  begin
    perform public.save_sale((select v from t_ids where k = 'b_sale'), false, date '2026-11-02', null, '', 1, '',
      jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL foreign sale edited';
  exception when foreign_key_violation then null; end;
  begin
    perform public.cancel_sale((select v from t_ids where k = 'b_sale'), '');
    raise exception 'FAIL foreign sale cancelled';
  exception when foreign_key_violation then null; end;

  -- ============ validation ============
  insert into public.items (name, unit_id) values ('Перевірки', un) returning id into it;
  perform public.save_purchase(null, date '2026-11-01', it, 100, 10, '');
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '', '[]'::jsonb);
    raise exception 'FAIL no lines'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '',
      jsonb_build_array(pg_temp.ln(it, 1, 1), pg_temp.ln(it, 2, 1)));
    raise exception 'FAIL duplicate item'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '',
      jsonb_build_array(jsonb_build_object('qty', 1, 'list_price', 1)));
    raise exception 'FAIL line without item'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 0, 1)));
    raise exception 'FAIL qty 0'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1.2345, 1)));
    raise exception 'FAIL qty 4 decimals'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, -1)));
    raise exception 'FAIL negative price'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1.23456)));
    raise exception 'FAIL price 5 decimals'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', -1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL negative received'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1.234, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL received 3 decimals'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, public.kyiv_today() + 1, null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL future date'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', c, 'Інший', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL client and name'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', c_arch, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL archived client'; exception when foreign_key_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', (select v from t_ids where k = 'b_client'), '', 1, '',
      jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL foreign client'; exception when foreign_key_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '',
      jsonb_build_array(pg_temp.ln((select v from t_ids where k = 'b_item'), 1, 1)));
    raise exception 'FAIL foreign item'; exception when foreign_key_violation then null; end;
  begin perform public.save_sale(null, true, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL null id'; exception when check_violation then null; end;
  begin perform public.save_sale(gen_random_uuid(), false, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL edit of missing sale'; exception when foreign_key_violation then null; end;
  -- archived item: no new lines, kept line still editable
  s := gen_random_uuid();
  -- (since migration 20261204175549 an item is archived only at zero stock: the rest is written off,
  --  and the kept line changes only its price, so the archived item keeps zero stock)
  perform public.save_sale(s, true, date '2026-11-06', null, '', 20, '', jsonb_build_array(pg_temp.ln(it, 2, 10)));
  perform public.save_stock_adjustment(it, date '2026-11-06', 'writeoff', 98, 10, '');  -- whole rest at its value (98 × 10 = 980)
  update public.items set archived_at = now() where id = it;
  begin perform public.save_sale(gen_random_uuid(), true, date '2026-11-06', null, '', 1, '', jsonb_build_array(pg_temp.ln(it, 1, 1)));
    raise exception 'FAIL archived item in new sale'; exception when foreign_key_violation then null; end;
  perform public.save_sale(s, false, date '2026-11-06', null, '', 30, '', jsonb_build_array(pg_temp.ln(it, 2, 15)));
  perform pg_temp.item_is('archived item kept line', it, 0, 0);
  if (select amount_received from public.sales where id = s) <> 30 then
    raise exception 'FAIL archived item kept line not edited';
  end if;

  -- ============ unit fixed after a sale; direct writes closed ============
  begin
    update public.items set unit_id = un2 where id = (select v from t_ids where k = 'item_a');
    raise exception 'FAIL unit changed after sale';
  exception when insufficient_privilege then null; end;
  begin insert into public.sales (date, amount_received) values (current_date, 1);
    raise exception 'FAIL direct sales insert'; exception when insufficient_privilege then null; end;
  begin update public.sales set amount_received = 1 where id = (select v from t_ids where k = 'sale_a');
    raise exception 'FAIL direct sales update'; exception when insufficient_privilege then null; end;
  begin update public.sale_items set cost = 0 where sale_id = (select v from t_ids where k = 'sale_a');
    raise exception 'FAIL direct line update'; exception when insufficient_privilege then null; end;
  begin delete from public.sales where id = (select v from t_ids where k = 'sale_a');
    raise exception 'FAIL sales delete'; exception when insufficient_privilege then null; end;

  -- ============ stock history and money ============
  select * into rec from public.v_stock_history where sale_id = (select v from t_ids where k = 'sale_b') order by seq limit 1;
  if rec.kind <> 'sale' or rec.buyer <> 'Покупець' or rec.amount is null then
    raise exception 'FAIL stock history sale row % % %', rec.kind, rec.buyer, rec.amount;
  end if;
  -- every active sale: Σ revenue of active lines = amount_received
  if exists (
    select 1 from public.sales s2
    where s2.cancelled_at is null
      and s2.amount_received <> (select coalesce(sum(revenue), 0) from public.sale_items si
                                 where si.sale_id = s2.id and si.cancelled_at is null)
  ) then raise exception 'FAIL Σ revenue ≠ received'; end if;
  -- every active line has revenue and cost; removed / cancelled lines are not in the stock replay
  if exists (select 1 from public.sale_items where cancelled_at is null and (revenue is null or cost is null)) then
    raise exception 'FAIL line without revenue or cost';
  end if;
  -- money in for the sales of 04.11 = received of active sales on that date only
  perform pg_temp.eq('money in 04.11',
    (select sum(amount_received) from public.sales where date = date '2026-11-04' and cancelled_at is null), 4400);
end $$;

-- ===================== user B: own data untouched, A invisible =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000006b2","role":"authenticated"}', true);
do $$
begin
  perform pg_temp.item_is('B item', (select v from t_ids where k = 'b_item'), 4, 400);
  if (select count(*) from public.sales) <> 1 or (select count(*) from public.sale_items) <> 1 then
    raise exception 'FAIL B sees foreign sales';
  end if;
  if (select amount_received from public.sales) <> 150 then raise exception 'FAIL B sale changed'; end if;
end $$;
reset role;

-- ===================== cache = full recost from zero (sales included) =====================
do $$
declare
  before_items jsonb; after_items jsonb; before_lines jsonb; after_lines jsonb; r record;
begin
  select jsonb_agg(jsonb_build_array(id, stock_qty, stock_value, avg_cost) order by id) into before_items from public.items;
  select jsonb_agg(jsonb_build_array(id, cost) order by id) into before_lines from public.sale_items where cancelled_at is null;
  update public.items set stock_qty = 0, stock_value = 0;
  update public.sale_items set cost = null where cancelled_at is null;
  update public.usages set total_cost = null where cancelled_at is null;
  for r in select id from public.items order by id loop perform public.recost_item(r.id); end loop;
  select jsonb_agg(jsonb_build_array(id, stock_qty, stock_value, avg_cost) order by id) into after_items from public.items;
  select jsonb_agg(jsonb_build_array(id, cost) order by id) into after_lines from public.sale_items where cancelled_at is null;
  if before_items is distinct from after_items then raise exception 'FAIL item cache ≠ full recost'; end if;
  if before_lines is distinct from after_lines then raise exception 'FAIL sale costs ≠ full recost'; end if;
end $$;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin perform 1 from public.sales; raise exception 'FAIL anon reads sales';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.sale_items; raise exception 'FAIL anon reads sale lines';
  exception when insufficient_privilege then null; end;
  begin perform public.save_sale(gen_random_uuid(), true, current_date, null, '', 1, '', '[]'::jsonb);
    raise exception 'FAIL anon saves sale';
  exception when insufficient_privilege then null; end;
  begin perform public.cancel_sale(gen_random_uuid(), '');
    raise exception 'FAIL anon cancels sale';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===================== privilege matrix =====================
do $$
declare t text;
begin
  foreach t in array array['sales', 'sale_items'] loop
    if has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert')
       or has_table_privilege('authenticated', 'public.' || t, 'update')
       or has_table_privilege('authenticated', 'public.' || t, 'delete')
       or not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'FAIL privileges on %', t;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.recost_item(uuid)', 'execute')
     or has_function_privilege('anon', 'public.save_sale(uuid, boolean, date, uuid, text, numeric, text, jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.cancel_sale(uuid, text)', 'execute') then
    raise exception 'FAIL function privileges';
  end if;
end $$;

select 'stage5: all checks passed' as result;

rollback;
