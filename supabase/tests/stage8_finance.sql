-- Stage 8 database checks: v_operations — the single source of all finance numbers.
-- Scenario Н (plan v15, section 11): October / November money, stock and profit to the hryvnia;
-- profit by the approved formula; purchases never in profit; object expenses not counted twice;
-- cancelled records listed but excluded; one-time categories grouped by normalized name;
-- RLS, anon, security_invoker. One transaction, always rolled back. Failures abort with "FAIL …".
-- (Completion and corrections happen «now», so their rows are dated today in Kyiv; money and stock
-- rows keep their business dates, as in the plan.)

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-00000000aaa1', 'authenticated', 'authenticated', 'stage8-a@test.local'),
  ('00000000-0000-4000-8000-00000000bbb2', 'authenticated', 'authenticated', 'stage8-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

/** Sum of a v_operations column over [d1, d2], not cancelled. */
create function pg_temp.total(col text, d1 date, d2 date) returns numeric
language plpgsql as $$
declare r numeric;
begin
  execute format('select coalesce(sum(%I), 0) from public.v_operations where cancelled_at is null and date between $1 and $2', col)
    into r using d1, d2;
  return r;
end $$;

create function pg_temp.ln(p_item uuid, p_qty numeric, p_price numeric) returns jsonb
language sql as $$ select jsonb_build_object('item_id', p_item, 'qty', p_qty, 'list_price', p_price) $$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.total(text, date, date) to authenticated;
grant execute on function pg_temp.ln(uuid, numeric, numeric) to authenticated;

-- ===================== user B: one payment, must stay invisible to A =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000bbb2","role":"authenticated"}', true);
do $$
declare c uuid; o uuid;
begin
  perform public.ensure_starter_data();
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Б', 'Б', 1000) returning id into o;
  insert into public.client_payments (object_id, date, amount) values (o, date '2026-10-05', 999);
end $$;

-- ===================== user A: scenario Н =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000aaa1","role":"authenticated"}', true);

do $$
declare
  un uuid; c uuid; oc uuid; od uuid; plaster uuid; rent uuid; transport uuid; ads uuid;
  e_dup uuid; e_tr uuid; u uuid; pay_x uuid; s uuid := gen_random_uuid();
  today date := public.kyiv_today(); n int; v numeric; rec record;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into rent from public.expense_categories where name = 'Оренда';
  select id into transport from public.expense_categories where name = 'Транспорт / паливо';
  select id into ads from public.expense_categories where name = 'Реклама';
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'C', 'C', 100000) returning id into oc;
  insert into public.objects (client_id, address, name) values (c, 'Д', 'Д') returning id into od;
  insert into public.items (name, unit_id) values ('Штукатурка', un) returning id into plaster;

  -- October
  perform public.save_purchase(null, date '2026-10-01', plaster, 3, 550, '');
  insert into public.client_payments (object_id, date, amount) values (oc, date '2026-10-05', 70000);
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 800, rent, oc);
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 800, rent, oc) returning id into e_dup;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-12', 1500, transport, oc) returning id into e_tr;
  u := public.save_usage(null, date '2026-10-12', oc, plaster, 3, '');
  -- a cancelled payment: listed, never summed
  insert into public.client_payments (object_id, date, amount) values (oc, date '2026-10-06', 5000) returning id into pay_x;
  update public.client_payments set cancelled_at = now(), cancel_reason = 'помилка' where id = pay_x;

  perform public.complete_object(oc);
  perform pg_temp.eq('Н final', (select final_profit from public.objects where id = oc), 95250);

  -- November
  insert into public.client_payments (object_id, date, amount) values (oc, date '2026-11-03', 30000);
  update public.expenses set amount = 1200 where id = e_tr;                                   -- +300
  update public.expenses set cancelled_at = now(), cancel_reason = 'дубль' where id = e_dup;  -- +800
  perform public.save_usage(u, date '2026-10-12', oc, plaster, 2, '');                       -- +550
  perform public.save_purchase(null, date '2026-11-10', plaster, 20, 550, '');
  perform public.save_sale(s, true, date '2026-11-12', null, '', 3750, '', jsonb_build_array(pg_temp.ln(plaster, 5, 750)));
  perform public.save_usage(null, date '2026-11-14', od, plaster, 3, '');
  insert into public.expenses (date, amount, category_id) values (date '2026-11-20', 2000, ads);

  -- ============ ГРОШІ by business date ============
  perform pg_temp.eq('Oct money in', pg_temp.total('money_in', '2026-10-01', '2026-10-31'), 70000);
  perform pg_temp.eq('Oct money out', pg_temp.total('money_out', '2026-10-01', '2026-10-31'), 3650);
  perform pg_temp.eq('Nov money in', pg_temp.total('money_in', '2026-11-01', '2026-11-30'), 33750);
  perform pg_temp.eq('Nov money out', pg_temp.total('money_out', '2026-11-01', '2026-11-30'), 13000);

  -- ============ СКЛАД: start + in − to objects − sold = end; end = items cache ============
  perform pg_temp.eq('stock end Oct',
    pg_temp.total('stock_in', '2020-01-01', '2026-10-31') - pg_temp.total('stock_out_objects', '2020-01-01', '2026-10-31')
      - pg_temp.total('stock_out_sales', '2020-01-01', '2026-10-31'), 550);
  perform pg_temp.eq('Nov stock in', pg_temp.total('stock_in', '2026-11-01', '2026-11-30'), 11000);
  perform pg_temp.eq('Nov to objects', pg_temp.total('stock_out_objects', '2026-11-01', '2026-11-30'), 1650);
  perform pg_temp.eq('Nov sold at cost', pg_temp.total('stock_out_sales', '2026-11-01', '2026-11-30'), 2750);
  perform pg_temp.eq('stock end = items cache',
    pg_temp.total('stock_in', '2020-01-01', today) - pg_temp.total('stock_out_objects', '2020-01-01', today)
      - pg_temp.total('stock_out_sales', '2020-01-01', today),
    (select sum(stock_value) from public.items));
  perform pg_temp.eq('stock end Н', (select sum(stock_value) from public.items), 7150);

  -- ============ ПРИБУТОК: by kind and by the approved formula ============
  perform pg_temp.eq('profit completion', (select sum(profit) from public.v_operations where kind = 'completion'), 95250);
  perform pg_temp.eq('profit sales', (select sum(profit) from public.v_operations where kind = 'sale' and cancelled_at is null), 1000);
  perform pg_temp.eq('sale revenue', (select sum(revenue) from public.v_operations where kind = 'sale' and cancelled_at is null), 3750);
  perform pg_temp.eq('profit corrections', (select sum(profit) from public.v_operations where kind = 'correction'), 1650);
  perform pg_temp.eq('corrections rows', (select count(*) from public.v_operations where kind = 'correction'), 3);
  perform pg_temp.eq('profit general expenses',
    (select sum(profit) from public.v_operations where kind = 'expense' and cancelled_at is null), -2000);
  perform pg_temp.eq('no profit from purchases / payments / usages / object expenses',
    (select coalesce(sum(abs(profit)), 0) from public.v_operations
      where kind in ('purchase', 'payment', 'usage') or (kind = 'expense' and object_id is not null)), 0);
  perform pg_temp.eq('Н profit total 95 900', pg_temp.total('profit', '2020-01-01', today), 95900);
  -- the same number from the source tables, written independently
  select (select coalesce(sum(final_profit), 0) from public.objects where completed_at is not null)
       + (select coalesce(sum(s2.amount_received), 0) - coalesce(sum(x.cost), 0) from public.sales s2
            left join lateral (select sum(cost) cost from public.sale_items where sale_id = s2.id and cancelled_at is null) x on true
            where s2.cancelled_at is null)
       + (select coalesce(sum(coalesce((h.old_values ->> f.col)::numeric, 0)
              - case when h.action = 'cancel' then 0 else coalesce((h.new_values ->> f.col)::numeric, 0) end), 0)
            from public.operation_history h
            cross join lateral (select case h.table_name when 'expenses' then 'amount' else 'total_cost' end col) f
            join public.objects o on o.id = (h.old_values ->> 'object_id')::uuid
            where h.table_name in ('expenses', 'usages') and o.completed_at is not null and h.changed_at > o.completed_at
              and (h.action = 'cancel' or (h.old_values -> f.col) is distinct from (h.new_values -> f.col)))
       - (select coalesce(sum(amount), 0) from public.expenses where object_id is null and cancelled_at is null)
    into v;
  perform pg_temp.eq('formula from source tables', v, 95900);
  -- dates of profit rows: completion and corrections — Kyiv date of the moment (today here)
  perform pg_temp.eq('completion date', (select count(*) from public.v_operations where kind = 'completion' and date = today), 1);
  perform pg_temp.eq('corrections dated today', (select count(*) from public.v_operations where kind = 'correction' and date = today), 3);
  -- completion row carries the work price for margins
  perform pg_temp.eq('completion revenue', (select revenue from public.v_operations where kind = 'completion'), 100000);

  -- ============ list: cancelled rows present, excluded from sums ============
  perform pg_temp.eq('cancelled rows listed',
    (select count(*) from public.v_operations where cancelled_at is not null and id in (pay_x, e_dup)), 2);
  perform pg_temp.eq('all kinds present',
    (select count(distinct kind) from public.v_operations), 7);
  select * into rec from public.v_operations where kind = 'sale';
  if rec.item_name is distinct from 'Штукатурка × 5' or rec.party_name is not null then
    raise exception 'FAIL sale description: %', rec.item_name;
  end if;
  select * into rec from public.v_operations where id = e_tr;
  if rec.category_name <> 'Транспорт / паливо' or rec.object_address <> 'C' or rec.money_out <> 1200 then
    raise exception 'FAIL expense row';
  end if;

  -- ============ one-time categories: one key per normalized name ============
  insert into public.expenses (date, amount, category_name, object_id) values (date '2026-11-15', 100, '  Риштування  Б ', od);
  insert into public.expenses (date, amount, category_name) values (date '2026-11-16', 50, 'РИШТУВАННЯ Б');
  perform pg_temp.eq('one-time key', (select count(distinct category_key) from public.v_operations
    where kind = 'expense' and category_id is null), 1);
  perform pg_temp.eq('one-time sum', (select sum(money_out) from public.v_operations
    where category_key = 'once:риштування б'), 150);

  -- ============ RLS: B's payment invisible ============
  perform pg_temp.eq('B invisible', (select count(*) from public.v_operations where money_in = 999), 0);
end $$;

-- anon: nothing
set local role anon;
do $$
begin
  perform 1 from public.v_operations;
  raise exception 'FAIL anon reads v_operations';
exception when insufficient_privilege then null;
end $$;
reset role;

do $$
begin
  if not exists (select 1 from pg_class where oid = 'public.v_operations'::regclass
                 and 'security_invoker=true' = any (reloptions)) then
    raise exception 'FAIL view without security_invoker';
  end if;
  if has_table_privilege('authenticated', 'public.v_operations', 'insert')
     or has_table_privilege('anon', 'public.v_operations', 'select') then
    raise exception 'FAIL view privileges';
  end if;
end $$;

select 'stage8: all checks passed' as result;

rollback;
