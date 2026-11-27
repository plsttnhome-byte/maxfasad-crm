-- Stage 7 database checks: estimate lines, approval / change stamps, plan / fact (scenario E),
-- one-time categories matched by normalized name, completed / archived lock through direct queries,
-- RLS, privileges, security_invoker, and «the estimate changes no money, stock or profit».
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000009a1', 'authenticated', 'authenticated', 'stage7-a@test.local'),
  ('00000000-0000-4000-8000-0000000009b2', 'authenticated', 'authenticated', 'stage7-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

/** Everything the estimate must never touch: operations, history, stock cache, object money. */
create function pg_temp.money_snapshot() returns text
language sql as $$
  select concat_ws('|',
    (select count(*) from public.operation_history),
    (select count(*) || ':' || coalesce(sum(amount), 0) from public.expenses where cancelled_at is null),
    (select count(*) || ':' || coalesce(sum(total_cost), 0) from public.usages where cancelled_at is null),
    (select count(*) || ':' || coalesce(sum(total), 0) from public.purchases where cancelled_at is null),
    (select count(*) || ':' || coalesce(sum(amount), 0) from public.client_payments where cancelled_at is null),
    (select count(*) from public.sales),
    (select string_agg(concat_ws(',', stock_qty, stock_value, avg_cost, last_purchase_price), ';' order by id) from public.items),
    (select string_agg(concat_ws(',', price, completed_at, final_price, final_materials_cost,
       final_expenses_cost, final_profit), ';' order by id) from public.objects),
    (select string_agg(concat_ws(',', cost_total, expected_profit, paid), ';' order by id) from public.v_object_summary))
$$;

create function pg_temp.pvf(p_object uuid, p_kind text, p_key text)
returns table (plan_qty numeric, plan_amount numeric, fact_qty numeric, fact_amount numeric, one_time_name text)
language sql as $$
  select v.plan_qty, v.plan_amount, v.fact_qty, v.fact_amount, v.one_time_name
  from public.v_object_plan_vs_fact v where v.object_id = p_object and v.kind = p_kind and v.key = p_key
$$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.money_snapshot() to authenticated;
grant execute on function pg_temp.pvf(uuid, text, text) to authenticated;

-- ===================== user B: own object, item, category, line =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009b2","role":"authenticated"}', true);
do $$
declare c uuid; o uuid; un uuid; it uuid; l uuid;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Б', 'Б', 1000) returning id into o;
  insert into public.items (name, unit_id) values ('Товар Б', un) returning id into it;
  insert into public.estimate_lines (object_id, section, name, unit, qty, price)
    values (o, 'client', 'Робота Б', 'м²', 1, 100) returning id into l;
  insert into t_ids values ('b_object', o), ('b_item', it), ('b_line', l),
    ('b_category', (select id from public.expense_categories order by sort limit 1));
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009a1","role":"authenticated"}', true);

do $$
declare
  un uuid; c uuid; oc uuid; od uuid; oa uuid; plaster uuid; old_item uuid; hidden_cat uuid;
  rent uuid; transport uuid; e_rent uuid; e_dup uuid; e_tr uuid; u uuid;
  l uuid; l2 uuid; lm uuid; snap text; t1 timestamptz; t2 timestamptz; n int; s numeric; rec record;
  tx_start timestamptz := now();
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into rent from public.expense_categories where name = 'Оренда';
  select id into transport from public.expense_categories where name = 'Транспорт / паливо';
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'C', 'C', 100000) returning id into oc;
  insert into public.objects (client_id, address, name, price) values (c, 'Д', 'Д', 50000) returning id into od;
  insert into public.items (name, unit_id) values ('Штукатурка', un) returning id into plaster;
  perform public.save_purchase(null, date '2026-10-01', plaster, 3, 550, '');

  -- ============ amounts: computed by the database ============
  insert into public.estimate_lines (object_id, section, sort, name, unit, qty, price, amount)
    values (oc, 'client', 1, '  Утеплення фасаду ', ' м² ', 12.5, 340.4, 1) returning id into l;
  select * into rec from public.estimate_lines where id = l;
  perform pg_temp.eq('client amount = qty × price', rec.amount, 4255.00);
  if rec.name <> 'Утеплення фасаду' or rec.unit <> 'м²' then raise exception 'FAIL trim'; end if;
  insert into public.estimate_lines (object_id, section, name, unit, qty, price)
    values (oc, 'client', 'Дрібниці', 'шт', 3, 0.33) returning id into l2;
  perform pg_temp.eq('client amount rounding', (select amount from public.estimate_lines where id = l2), 0.99);
  update public.estimate_lines set qty = 2 where id = l2;
  perform pg_temp.eq('client amount after change', (select amount from public.estimate_lines where id = l2), 0.66);

  -- ============ E: plan 2 200 + 1 000 + 1 000 = 4 200 (materials at avg cost 550) ============
  insert into public.estimate_lines (object_id, section, item_id, qty, price)
    values (oc, 'material', plaster, 4, (select avg_cost from public.items where id = plaster)) returning id into lm;
  perform pg_temp.eq('E material plan', (select amount from public.estimate_lines where id = lm), 2200);
  insert into public.estimate_lines (object_id, section, category_id, amount) values (oc, 'expense', rent, 1000);
  insert into public.estimate_lines (object_id, section, category_id, amount) values (oc, 'expense', transport, 1000);
  -- Р2: the stored price does not follow the stock
  perform public.save_purchase(null, date '2026-10-02', plaster, 1, 950, '');
  perform pg_temp.eq('Р2 price fixed in line', (select price from public.estimate_lines where id = lm), 550);
  perform public.cancel_purchase((select id from public.purchases where item_id = plaster and unit_cost = 950), 'тест');

  -- ============ Н-facts: rent 800 + dup 800, transport 1 500, used 3 → complete 95 250 ============
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 800, rent, oc) returning id into e_rent;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 800, rent, oc) returning id into e_dup;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-12', 1500, transport, oc) returning id into e_tr;
  u := public.save_usage(null, date '2026-10-12', oc, plaster, 3, '');

  perform pg_temp.eq('E plan total (before completion)',
    (select sum(plan_amount) from public.v_object_plan_vs_fact where object_id = oc), 4200);
  perform pg_temp.eq('E fact total (before completion)',
    (select sum(fact_amount) from public.v_object_plan_vs_fact where object_id = oc), 4750);

  -- ============ no money / stock / profit effects (snapshot before vs after estimate work) ============
  snap := pg_temp.money_snapshot();
  insert into public.estimate_lines (object_id, section, name, unit, qty, price) values (oc, 'client', 'Тимчасовий', 'шт', 1, 10) returning id into l2;
  update public.estimate_lines set price = 20 where id = l2;
  update public.estimate_lines set sort = 5 where id = lm;
  delete from public.estimate_lines where id = l2;
  if pg_temp.money_snapshot() <> snap then raise exception 'FAIL estimate changed money / stock / profit'; end if;
  insert into public.estimate_lines (object_id, section, name, unit, qty, price) values (oc, 'client', 'Тимчасовий', 'шт', 1, 10) returning id into l2;
  delete from public.estimate_lines where id = l2;

  -- ============ Р1: approval and change stamps ============
  begin
    update public.objects set estimate_approved_at = now() where id = od;  -- no client lines
    raise exception 'FAIL approval without client lines';
  exception when check_violation then null; end;
  update public.objects set estimate_approved_at = '2000-01-01' where id = oc;  -- server replaces the time
  t1 := (select estimate_approved_at from public.objects where id = oc);
  if not coalesce(t1 > tx_start, false) then raise exception 'FAIL approval time not server time'; end if;
  if (select estimate_changed_at > estimate_approved_at from public.objects where id = oc) then
    raise exception 'FAIL changed after approval right after approval';
  end if;
  -- material / expense lines and no-op updates do not touch the client stamp
  t2 := (select estimate_changed_at from public.objects where id = oc);
  update public.estimate_lines set qty = 4 where id = lm;          -- same value (no-op)
  update public.estimate_lines set sort = 7 where id = lm;          -- material
  update public.estimate_lines set name = name where id = l;        -- client, no-op
  if (select estimate_changed_at from public.objects where id = oc) is distinct from t2 or t2 is null then
    raise exception 'FAIL stamp changed by material line or no-op';
  end if;
  -- insert, update, delete of a client line → changed after approval
  insert into public.estimate_lines (object_id, section, name, unit, qty, price) values (oc, 'client', 'Відкоси', 'м.п.', 10, 150) returning id into l2;
  if not coalesce((select estimate_changed_at > estimate_approved_at from public.objects where id = oc), false) then
    raise exception 'FAIL insert not marked';
  end if;
  update public.objects set estimate_approved_at = now() where id = oc;  -- re-approval
  if not coalesce((select estimate_approved_at from public.objects where id = oc) > t1, false) then
    raise exception 'FAIL re-approval did not update';
  end if;
  update public.estimate_lines set qty = 11 where id = l2;
  if not coalesce((select estimate_changed_at > estimate_approved_at from public.objects where id = oc), false) then
    raise exception 'FAIL update not marked';
  end if;
  update public.objects set estimate_approved_at = now() where id = oc;
  delete from public.estimate_lines where id = l2;
  if not coalesce((select estimate_changed_at > estimate_approved_at from public.objects where id = oc), false) then
    raise exception 'FAIL delete not marked';
  end if;
  update public.objects set estimate_approved_at = now() where id = oc;

  -- ============ validation ============
  begin
    insert into public.estimate_lines (object_id, section, unit, qty, price) values (oc, 'client', 'шт', 1, 1);
    raise exception 'FAIL client line without name';
  exception when check_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, name, qty, price) values (oc, 'client', 'Х', 1, 1.005);
    raise exception 'FAIL client price with 3 decimals';
  exception when check_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, name, qty, price) values (oc, 'client', 'Х', 0, 1);
    raise exception 'FAIL qty 0';
  exception when check_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, qty, price) values (oc, 'material', 1, 1);
    raise exception 'FAIL material without item';
  exception when check_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, category_id, name, amount) values (oc, 'expense', rent, 'Разова', 10);
    raise exception 'FAIL expense with both category and name';
  exception when check_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, category_id, amount) values (oc, 'expense', rent, 0);
    raise exception 'FAIL expense amount 0';
  exception when check_violation then null; end;
  begin
    update public.estimate_lines set section = 'client' where id = lm;
    raise exception 'FAIL section change';
  exception when insufficient_privilege then null; end;
  begin
    update public.estimate_lines set object_id = od where id = lm;
    raise exception 'FAIL object change';
  exception when insufficient_privilege then null; end;
  insert into public.items (name, unit_id) values ('Старий товар', un) returning id into old_item;
  update public.items set archived_at = now() where id = old_item;
  begin
    insert into public.estimate_lines (object_id, section, item_id, qty, price) values (od, 'material', old_item, 1, 1);
    raise exception 'FAIL archived item';
  exception when foreign_key_violation then null; end;
  insert into public.expense_categories (name, sort) values ('Прихована', 99) returning id into hidden_cat;
  update public.expense_categories set is_hidden = true where id = hidden_cat;
  begin
    insert into public.estimate_lines (object_id, section, category_id, amount) values (od, 'expense', hidden_cat, 10);
    raise exception 'FAIL hidden category';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, name, qty, price)
      values ((select v from t_ids where k = 'b_object'), 'client', 'Х', 1, 1);
    raise exception 'FAIL foreign object';
  exception when foreign_key_violation or insufficient_privilege then null; end;
  begin
    insert into public.estimate_lines (object_id, section, item_id, qty, price)
      values (od, 'material', (select v from t_ids where k = 'b_item'), 1, 1);
    raise exception 'FAIL foreign item';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.estimate_lines (object_id, section, category_id, amount)
      values (od, 'expense', (select v from t_ids where k = 'b_category'), 1);
    raise exception 'FAIL foreign category';
  exception when foreign_key_violation then null; end;

  -- ============ one-time categories: matched by normalized name, never lost from the fact ============
  insert into public.estimate_lines (object_id, section, name, amount) values (od, 'expense', '  Риштування   Б ', 3000);
  insert into public.estimate_lines (object_id, section, name, amount) values (od, 'expense', 'Підйомник', 700);
  insert into public.expenses (date, amount, category_name, object_id) values (date '2026-10-15', 2500, 'риштування б', od);
  insert into public.expenses (date, amount, category_name, object_id) values (date '2026-10-16', 400, 'РИШТУВАННЯ  Б', od);
  insert into public.expenses (date, amount, category_name, object_id) values (date '2026-10-16', 900, 'Вивіз сміття', od);
  select * into rec from pg_temp.pvf(od, 'expense', 'once:риштування б');
  perform pg_temp.eq('one-time matched plan', rec.plan_amount, 3000);
  perform pg_temp.eq('one-time matched fact', rec.fact_amount, 2900);
  if rec.one_time_name <> 'Риштування   Б' then raise exception 'FAIL one-time label %', rec.one_time_name; end if;
  select * into rec from pg_temp.pvf(od, 'expense', 'once:вивіз сміття');
  if rec.plan_amount is not null or rec.fact_amount <> 900 then raise exception 'FAIL fact-only one-time row'; end if;
  select * into rec from pg_temp.pvf(od, 'expense', 'once:підйомник');
  if rec.plan_amount <> 700 or rec.fact_amount is not null then raise exception 'FAIL plan-only one-time row'; end if;
  select count(*), sum(fact_amount) into n, s from public.v_object_plan_vs_fact where object_id = od and kind = 'expense';
  perform pg_temp.eq('one-time rows', n, 3);
  perform pg_temp.eq('one-time fact = all object expenses', s,
    (select sum(amount) from public.expenses where object_id = od and cancelled_at is null));

  -- ============ complete C (95 250), stage 6 corrections, E numbers ============
  perform public.complete_object(oc);
  perform pg_temp.eq('Н final profit', (select final_profit from public.objects where id = oc), 95250);
  update public.expenses set amount = 1200 where id = e_tr;                            -- +300
  update public.expenses set cancelled_at = now(), cancel_reason = 'дубль' where id = e_dup;  -- +800
  perform public.save_usage(u, date '2026-10-12', oc, plaster, 2, '');                -- +550
  perform pg_temp.eq('E plan total', (select sum(plan_amount) from public.v_object_plan_vs_fact where object_id = oc), 4200);
  perform pg_temp.eq('E fact total', (select sum(fact_amount) from public.v_object_plan_vs_fact where object_id = oc), 3100);
  perform pg_temp.eq('E plan profit', 100000 - 4200, 95800);
  perform pg_temp.eq('E fact profit', 100000 - (select sum(fact_amount) from public.v_object_plan_vs_fact where object_id = oc), 96900);
  select * into rec from pg_temp.pvf(oc, 'material', plaster::text);
  perform pg_temp.eq('E material plan qty', rec.plan_qty, 4);
  perform pg_temp.eq('E material fact qty', rec.fact_qty, 2);
  perform pg_temp.eq('E material fact', rec.fact_amount, 1100);
  perform pg_temp.eq('E rent fact', (select fact_amount from pg_temp.pvf(oc, 'expense', rent::text)), 800);
  perform pg_temp.eq('E transport fact', (select fact_amount from pg_temp.pvf(oc, 'expense', transport::text)), 1200);
  perform pg_temp.eq('E final unchanged', (select final_profit from public.objects where id = oc), 95250);
  -- fact − final = stage 6 corrections (same query as the stage 6 test)
  select sum(coalesce((h.old_values ->> f.col)::numeric, 0)
           - case when h.action = 'cancel' then 0 else coalesce((h.new_values ->> f.col)::numeric, 0) end)
    into s
  from public.operation_history h
  cross join lateral (select case h.table_name when 'expenses' then 'amount' else 'total_cost' end as col) f
  join public.objects o on o.id = (h.old_values ->> 'object_id')::uuid
  where h.table_name in ('expenses', 'usages') and o.id = oc and h.changed_at > o.completed_at
    and (h.action = 'cancel' or (h.old_values -> f.col) is distinct from (h.new_values -> f.col));
  perform pg_temp.eq('E difference = corrections', 96900 - 95250, s);

  -- ============ completed: estimate read-only even through direct queries ============
  begin
    insert into public.estimate_lines (object_id, section, name, qty, price) values (oc, 'client', 'Х', 1, 1);
    raise exception 'FAIL insert into completed estimate';
  exception when insufficient_privilege then null; end;
  begin
    update public.estimate_lines set qty = 5 where id = lm;
    raise exception 'FAIL update completed estimate';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.estimate_lines where id = l;
    raise exception 'FAIL delete from completed estimate';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set estimate_approved_at = now() where id = oc;
    raise exception 'FAIL approve completed estimate';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set estimate_approved_at = null where id = oc;
    raise exception 'FAIL clear approval of completed estimate';
  exception when insufficient_privilege then null; end;
  perform pg_temp.eq('completed lines kept', (select count(*) from public.estimate_lines where object_id = oc), 5);

  -- ============ archived: read-only; back from archive → editable ============
  insert into public.objects (client_id, address, name) values (c, 'А', 'А') returning id into oa;
  insert into public.estimate_lines (object_id, section, name, qty, price) values (oa, 'client', 'Робота', 1, 100) returning id into l2;
  update public.objects set archived_at = now() where id = oa;
  begin
    insert into public.estimate_lines (object_id, section, name, qty, price) values (oa, 'client', 'Х', 1, 1);
    raise exception 'FAIL insert into archived estimate';
  exception when insufficient_privilege then null; end;
  begin
    update public.estimate_lines set qty = 2 where id = l2;
    raise exception 'FAIL update archived estimate';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.estimate_lines where id = l2;
    raise exception 'FAIL delete from archived estimate';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set estimate_approved_at = now() where id = oa;
    raise exception 'FAIL approve archived estimate';
  exception when insufficient_privilege then null; end;
  update public.objects set archived_at = null where id = oa;
  update public.estimate_lines set qty = 2 where id = l2;
  delete from public.estimate_lines where id = l2;
  perform pg_temp.eq('unarchived estimate editable', (select count(*) from public.estimate_lines where object_id = oa), 0);

  -- ============ RLS: user B is invisible and untouchable ============
  perform pg_temp.eq('B line invisible', (select count(*) from public.estimate_lines where id = (select v from t_ids where k = 'b_line')), 0);
  update public.estimate_lines set qty = 9 where id = (select v from t_ids where k = 'b_line');
  delete from public.estimate_lines where id = (select v from t_ids where k = 'b_line');
  perform pg_temp.eq('B plan/fact invisible',
    (select count(*) from public.v_object_plan_vs_fact where object_id = (select v from t_ids where k = 'b_object')), 0);
  insert into t_ids values ('oc', oc);
end $$;

-- user B: own line untouched by A; A's estimate and plan / fact invisible
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009b2","role":"authenticated"}', true);
do $$
begin
  perform pg_temp.eq('B line intact', (select qty from public.estimate_lines where id = (select v from t_ids where k = 'b_line')), 1);
  perform pg_temp.eq('A lines invisible to B', (select count(*) from public.estimate_lines where object_id = (select v from t_ids where k = 'oc')), 0);
  perform pg_temp.eq('A plan/fact invisible to B', (select count(*) from public.v_object_plan_vs_fact where object_id = (select v from t_ids where k = 'oc')), 0);
  begin
    update public.objects set estimate_changed_at = now() where id = (select v from t_ids where k = 'b_object');
    raise exception 'FAIL estimate_changed_at writable';
  exception when insufficient_privilege then null; end;
end $$;

-- anon: nothing
set local role anon;
do $$
begin
  begin
    perform 1 from public.estimate_lines;
    raise exception 'FAIL anon reads estimate_lines';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.v_object_plan_vs_fact;
    raise exception 'FAIL anon reads plan / fact';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===================== privileges and structure =====================
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.estimate_lines'::regclass) then
    raise exception 'FAIL RLS off';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.v_object_plan_vs_fact'::regclass
                 and 'security_invoker=true' = any (reloptions)) then
    raise exception 'FAIL view without security_invoker';
  end if;
  if has_column_privilege('authenticated', 'public.objects', 'estimate_changed_at', 'update')
     or has_column_privilege('authenticated', 'public.objects', 'estimate_approved_at', 'insert')
     or not has_column_privilege('authenticated', 'public.objects', 'estimate_approved_at', 'update')
     or has_column_privilege('authenticated', 'public.estimate_lines', 'owner_id', 'update')
     or has_column_privilege('authenticated', 'public.estimate_lines', 'object_id', 'update')
     or has_column_privilege('authenticated', 'public.estimate_lines', 'section', 'update')
     or not has_table_privilege('authenticated', 'public.estimate_lines', 'delete')
     or has_table_privilege('anon', 'public.estimate_lines', 'select') then
    raise exception 'FAIL column privileges';
  end if;
  if has_function_privilege('authenticated', 'public.trg_estimate_line_guard()', 'execute')
     or has_function_privilege('authenticated', 'public.trg_estimate_changed()', 'execute')
     or has_function_privilege('authenticated', 'public.trg_completed_object_lock()', 'execute')
     or has_function_privilege('authenticated', 'public.trg_object_guard()', 'execute') then
    raise exception 'FAIL trigger functions executable';
  end if;
  if exists (select 1 from pg_trigger where tgrelid = 'public.estimate_lines'::regclass
             and tgfoid = 'public.trg_forbid_delete()'::regprocedure) then
    raise exception 'FAIL delete forbidden on estimate_lines';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.estimate_lines'::regclass and not tgisinternal) <> 4 then
    raise exception 'FAIL estimate triggers';
  end if;
  if exists (select 1 from pg_trigger where tgrelid = 'public.estimate_lines'::regclass
             and tgfoid = 'public.trg_history_log()'::regprocedure) then
    raise exception 'FAIL estimate written to history';
  end if;
end $$;

select 'stage7: all checks passed' as result;

rollback;
