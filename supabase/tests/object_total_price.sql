-- One price model (migration 20261215150000): objects.price = the total agreed with the client.
-- Materials never add to it; earnings on materials (client price − cost, «Відсоток» or «Ціна за одиницю»)
-- are a part of the profit, counted once. Scenario of the owner (15.12.2026): total 100 000, materials at
-- cost 20 000, for the client 26 000, earnings 6 000, other expenses 30 000 → profit 50 000 (not 56 000).
-- One transaction, always rolled back. Failed check → "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000023a1', 'authenticated', 'authenticated', 'total-price@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;
grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000023a1","role":"authenticated"}', true);

do $$
declare
  un uuid; c uuid; rent uuid; foam uuid; o uuid; u1 uuid; u2 uuid; v record; rec record; n int; s numeric;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into rent from public.expense_categories where name = 'Оренда';
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into t_ids values ('client', c);
  insert into public.items (name, unit_id) values ('Пінопласт', un) returning id into foam;
  insert into t_ids values ('foam', foam);
  perform public.save_purchase(null, date '2026-11-01', foam, 200, 200, '');    -- 200 units × 200

  -- ============ 1. new object: the agreed total 100 000 ============
  insert into public.objects (client_id, address, name, price) values (c, 'O', 'O', 100000) returning id into o;
  insert into t_ids values ('o', o);

  -- ============ 2–3. materials in both ways ============
  u1 := public.save_usage(null, date '2026-11-10', o, foam, 60, '', 30);        -- cost 12 000, client 15 600
  u2 := public.save_usage(null, date '2026-11-10', o, foam, 40, '', null, 260); -- cost 8 000, client 10 400
  insert into t_ids values ('u2', u2);
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-11-12', 30000, rent, o);

  -- ============ 4–6. the total stays, earnings are a part of the profit ============
  select * into v from public.v_object_summary where id = o;
  perform pg_temp.eq('total stays 100 000', v.total_price, 100000);
  perform pg_temp.eq('price stays 100 000', (select price from public.objects where id = o), 100000);
  perform pg_temp.eq('materials at cost', v.materials_total, 20000);
  perform pg_temp.eq('materials for the client', v.materials_price, 26000);
  perform pg_temp.eq('earnings on materials', v.markup_amount, 6000);
  perform pg_temp.eq('profit = 100 000 − 20 000 − 30 000 (not 56 000)', v.expected_profit, 50000);
  perform pg_temp.eq('left to pay = the total', v.left_to_pay, 100000);
  insert into public.client_payments (object_id, date, amount) values (o, date '2026-11-13', 40000);
  perform pg_temp.eq('left to pay after 40 000', (select left_to_pay from public.v_object_summary where id = o), 60000);

  -- ============ 7. qty change before completion: only cost / earnings / profit move ============
  perform public.save_usage(u2, date '2026-11-10', o, foam, 30, '');            -- cost 6 000, client 7 800
  perform pg_temp.eq('u2 keeps 260 / unit', (select client_unit_price from public.usages where id = u2), 260);
  select * into v from public.v_object_summary where id = o;
  perform pg_temp.eq('qty: total stays', v.total_price, 100000);
  perform pg_temp.eq('qty: materials', v.materials_total, 18000);
  perform pg_temp.eq('qty: earnings = 3 600 + 1 800', v.markup_amount, 5400);
  perform pg_temp.eq('qty: profit', v.expected_profit, 52000);
  perform pg_temp.eq('qty: left to pay', v.left_to_pay, 60000);

  -- ============ 8. completion fixes the agreed total ============
  perform public.complete_object(o);
  select * into rec from public.objects where id = o;
  perform pg_temp.eq('final price = the total', rec.final_price, 100000);
  perform pg_temp.eq('final profit', rec.final_profit, 52000);
  perform pg_temp.eq('final earnings (display)', rec.final_markup_amount, 5400);
  perform pg_temp.eq('final materials', rec.final_materials_cost, 18000);
  perform pg_temp.eq('breakdown rows', jsonb_array_length(rec.final_materials), 2);
  perform pg_temp.eq('Σ breakdown client = 15 600 + 7 800',
    (select sum((x ->> 'client')::numeric) from jsonb_array_elements(rec.final_materials) x), 23400);
  select * into v from public.v_operations where kind = 'completion' and id = o;
  perform pg_temp.eq('finance revenue = the total', v.revenue, 100000);
  perform pg_temp.eq('finance profit counted once', v.profit, 52000);
end $$;

-- ===================== 9–11. after completion =====================
do $$
declare o uuid; u2 uuid; foam uuid; rent uuid; v record; s numeric; n int;
begin
  select t.v into o from t_ids t where t.k = 'o';
  select t.v into u2 from t_ids t where t.k = 'u2';
  select t.v into foam from t_ids t where t.k = 'foam';
  select id into rent from public.expense_categories where name = 'Оренда';
  -- receipts after completion: no new materials or object expenses — the total cannot grow
  begin
    perform public.save_usage(null, date '2026-11-20', o, foam, 5, '', 30);
    raise exception 'FAIL new material after completion';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;
  begin
    insert into public.expenses (date, amount, category_id, object_id) values (date '2026-11-20', 500, rent, o);
    raise exception 'FAIL new object expense after completion';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.eq('after refused receipts: total', (select total_price from public.v_object_summary where id = o), 100000);
  perform pg_temp.eq('after refused receipts: price', (select price from public.objects where id = o), 100000);

  -- qty correction after completion: cost and profit, never the total
  perform public.save_usage(u2, date '2026-11-10', o, foam, 35, '');            -- +5 × 200
  select * into v from public.v_object_summary where id = o;
  perform pg_temp.eq('correction: total stays', v.total_price, 100000);
  perform pg_temp.eq('correction: profit', v.expected_profit, 51000);
  perform pg_temp.eq('correction: left to pay', v.left_to_pay, 60000);
  perform pg_temp.eq('correction: earnings stay as fixed', v.markup_amount, 5400);
  select sum(profit) into s from public.v_operations where kind = 'correction' and object_id = o;
  perform pg_temp.eq('correction row', s, -1000);
  begin
    perform public.save_usage(u2, date '2026-11-10', o, foam, 35, '', null, 300);
    raise exception 'FAIL client price changed after completion';
  exception when insufficient_privilege then null;
  end;

  -- the owner changes the agreed total himself
  perform public.correct_completed_price(o, 105000);
  select * into v from public.v_object_summary where id = o;
  perform pg_temp.eq('owner correction: total', v.total_price, 105000);
  perform pg_temp.eq('owner correction: profit', v.expected_profit, 56000);
  perform pg_temp.eq('owner correction: left to pay', v.left_to_pay, 65000);
  select sum(profit) into s from public.v_operations where object_id = o and kind in ('completion', 'correction');
  perform pg_temp.eq('finance = card', s, v.expected_profit);
end $$;

-- ===================== 12. an old record without a way stays without one =====================
do $$
declare c uuid; foam uuid; l uuid; ul uuid;
begin
  select t.v into c from t_ids t where t.k = 'client';
  select t.v into foam from t_ids t where t.k = 'foam';
  insert into public.objects (client_id, address, name, price) values (c, 'L', 'L', 62000) returning id into l;
  ul := public.save_usage(null, date '2026-11-14', l, foam, 2, '');             -- new record: default 30 %
  perform pg_temp.eq('new record: default 30', (select markup_percent from public.usages where id = ul), 30);
  insert into t_ids values ('l', l), ('ul', ul);
end $$;

reset role;
alter table public.usages disable trigger user;
update public.usages set markup_percent = null where id = (select t.v from t_ids t where t.k = 'ul');  -- as before 14.12
alter table public.usages enable trigger user;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000023a1","role":"authenticated"}', true);

do $$
declare l uuid; ul uuid; foam uuid; v record;
begin
  select t.v into l from t_ids t where t.k = 'l';
  select t.v into ul from t_ids t where t.k = 'ul';
  select t.v into foam from t_ids t where t.k = 'foam';
  select * into v from public.v_object_summary where id = l;
  perform pg_temp.eq('old record: total', v.total_price, 62000);
  perform pg_temp.eq('old record: earnings 0', v.markup_amount, 0);
  perform pg_temp.eq('old record: profit = 62 000 − 400', v.expected_profit, 61600);
  perform public.save_usage(ul, date '2026-11-14', l, foam, 3, '');
  if (select markup_percent from public.usages where id = ul) is not null then
    raise exception 'FAIL old record got the default percent on a qty change';
  end if;
  perform public.complete_object(l);
  perform pg_temp.eq('old record: final price', (select final_price from public.objects where id = l), 62000);
  perform pg_temp.eq('old record: final earnings 0', (select final_markup_amount from public.objects where id = l), 0);
end $$;

select 'object_total_price: all checks passed' as result;

rollback;
