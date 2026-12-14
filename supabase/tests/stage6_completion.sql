-- Stage 6 database checks: complete_object, completed-object lock, corrections after completion.
-- Plan scenarios Н and К1–К3; corrections from operation_history (old − new, cancel: new = 0,
-- month = Kyiv date of the change); clock_timestamp() for changed_at / completed_at.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000008a1', 'authenticated', 'authenticated', 'stage6-a@test.local'),
  ('00000000-0000-4000-8000-0000000008b2', 'authenticated', 'authenticated', 'stage6-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

/** Corrections of one completed object — the same query as described in the stage 6 migration. */
create function pg_temp.corrections(p_object uuid)
returns table (table_name text, action text, source text, changed_at timestamptz, kyiv_month date, correction numeric)
language sql as $$
  select h.table_name, h.action, h.source, h.changed_at,
         date_trunc('month', h.changed_at at time zone 'Europe/Kyiv')::date,
         coalesce((h.old_values ->> f.col)::numeric, 0)
           - case when h.action = 'cancel' then 0 else coalesce((h.new_values ->> f.col)::numeric, 0) end
  from public.operation_history h
  cross join lateral (select case h.table_name when 'expenses' then 'amount' else 'total_cost' end as col) f
  join public.objects o on o.id = (h.old_values ->> 'object_id')::uuid
  where h.table_name in ('expenses', 'usages')
    and o.id = p_object
    and o.completed_at is not null
    and h.changed_at > o.completed_at
    and (h.action = 'cancel' or (h.old_values -> f.col) is distinct from (h.new_values -> f.col))
$$;

create function pg_temp.final_is(label text, p_object uuid, price numeric, mat numeric, exp numeric, profit numeric)
returns void language plpgsql as $$
declare o record;
begin
  select * into o from public.objects where id = p_object;
  perform pg_temp.eq(label || ' final_price', o.final_price, price);
  perform pg_temp.eq(label || ' final_materials_cost', o.final_materials_cost, mat);
  perform pg_temp.eq(label || ' final_expenses_cost', o.final_expenses_cost, exp);
  perform pg_temp.eq(label || ' final_profit', o.final_profit, profit);
end $$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.corrections(uuid) to authenticated;
grant execute on function pg_temp.final_is(text, uuid, numeric, numeric, numeric, numeric) to authenticated;

-- ===================== user B: own object to attack later =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000008b2","role":"authenticated"}', true);
do $$
declare c uuid; o uuid;
begin
  perform public.ensure_starter_data();
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Б', 'Б', 1000) returning id into o;
  insert into t_ids values ('b_object', o);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000008a1","role":"authenticated"}', true);

do $$
declare
  un uuid; c uuid; oc uuid; od uuid; ok uuid; orr uuid; o_arch uuid; o_noprice uuid;
  plaster uuid; it uuid; p uuid; p2 uuid; u uuid; u2 uuid;
  rent uuid; transport uuid; e_rent uuid; e_dup uuid; e_tr uuid; e_k uuid; e_other uuid;
  n int; s numeric; rec record; done_at timestamptz; tx_start timestamptz := now();
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  select id into rent from public.expense_categories where name = 'Оренда';
  select id into transport from public.expense_categories where name = 'Транспорт / паливо';
  insert into public.clients (name) values ('Клієнт') returning id into c;

  -- ============ Н: C 100 000; materials 3 × 550; rent 800 + duplicate 800; transport 1 500 ============
  insert into public.objects (client_id, address, name, price) values (c, 'C', 'C', 100000) returning id into oc;
  insert into public.objects (client_id, address, name) values (c, 'Д', 'Д') returning id into od;
  insert into t_ids values ('oc', oc);
  insert into public.items (name, unit_id) values ('Штукатурка', un) returning id into plaster;
  p := public.save_purchase(null, date '2026-10-01', plaster, 3, 550, '');
  insert into public.client_payments (object_id, date, amount) values (oc, date '2026-10-05', 70000);
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 800, rent, oc) returning id into e_rent;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 800, rent, oc) returning id into e_dup;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-12', 1500, transport, oc) returning id into e_tr;
  u := public.save_usage(null, date '2026-10-12', oc, plaster, 3, '');

  perform public.complete_object(oc);
  perform pg_temp.final_is('Н', oc, 100000, 1650, 3100, 95250);
  select * into rec from public.objects where id = oc;
  if not (select is_completed from public.object_statuses where id = rec.status_id) then
    raise exception 'FAIL Н status not completed';
  end if;
  done_at := rec.completed_at;
  -- completed_at is the real moment (clock_timestamp), later than the start of this transaction
  if not (done_at > tx_start) then raise exception 'FAIL completed_at is the transaction start'; end if;
  perform pg_temp.eq('Н margin ‰', round(rec.final_profit / rec.final_price * 1000), 953);
  -- no corrections yet: everything before completion is inside the final result
  select count(*) into n from pg_temp.corrections(oc);
  perform pg_temp.eq('Н corrections at completion', n, 0);

  -- «November»: transport 1 500 → 1 200 (+300), duplicate cancelled (+800), usage 3 → 2 (+550)
  update public.expenses set amount = 1200 where id = e_tr;
  update public.expenses set cancelled_at = now(), cancel_reason = 'дубль' where id = e_dup;
  perform public.save_usage(u, date '2026-10-12', oc, plaster, 2, '');
  select count(*), sum(correction) into n, s from pg_temp.corrections(oc);
  perform pg_temp.eq('Н corrections rows (qty row not counted)', n, 3);
  perform pg_temp.eq('Н corrections total', s, 1650);
  perform pg_temp.eq('Н transport', (select correction from pg_temp.corrections(oc) where table_name = 'expenses' and action = 'update'), 300);
  perform pg_temp.eq('Н duplicate', (select correction from pg_temp.corrections(oc) where action = 'cancel'), 800);
  perform pg_temp.eq('Н materials', (select correction from pg_temp.corrections(oc) where table_name = 'usages'), 550);
  if exists (select 1 from pg_temp.corrections(oc) where table_name = 'usages' and source <> 'recost') then
    raise exception 'FAIL Н materials correction must come from the recost row';
  end if;
  -- every correction: after completion, real time, current Kyiv month
  if exists (select 1 from pg_temp.corrections(oc) where not (changed_at > done_at and changed_at > tx_start)) then
    raise exception 'FAIL correction time';
  end if;
  if exists (select 1 from pg_temp.corrections(oc)
             where kyiv_month <> date_trunc('month', clock_timestamp() at time zone 'Europe/Kyiv')::date) then
    raise exception 'FAIL correction month';
  end if;
  -- final result never changes
  perform pg_temp.final_is('Н after corrections', oc, 100000, 1650, 3100, 95250);
  if (select completed_at from public.objects where id = oc) <> done_at then raise exception 'FAIL completed_at changed'; end if;
  -- the active object Д is untouched by all this
  if (select completed_at from public.objects where id = od) is not null then raise exception 'FAIL Д completed'; end if;

  -- ============ К1–К3: expense 1 000 → 1 300 (−300) → 1 200 (+100) → cancel (+1 200) = +1 000 ============
  insert into public.objects (client_id, address, name, price) values (c, 'K', 'K', 50000) returning id into ok;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-15', 1000, rent, ok) returning id into e_k;
  perform public.complete_object(ok);
  perform pg_temp.final_is('К start', ok, 50000, 0, 1000, 49000);
  update public.expenses set amount = 1300 where id = e_k;
  perform pg_temp.eq('К1', (select sum(correction) from pg_temp.corrections(ok)), -300);
  update public.expenses set amount = 1200 where id = e_k;
  perform pg_temp.eq('К2', (select sum(correction) from pg_temp.corrections(ok)), -200);
  update public.expenses set cancelled_at = now() where id = e_k;
  perform pg_temp.eq('К3 total', (select sum(correction) from pg_temp.corrections(ok)), 1000);
  select array_agg(correction order by changed_at) into rec from pg_temp.corrections(ok);
  if (select array_agg(correction order by changed_at) from pg_temp.corrections(ok)) <> array[-300, 100, 1200]::numeric[] then
    raise exception 'FAIL К steps %', (select array_agg(correction order by changed_at) from pg_temp.corrections(ok));
  end if;
  perform pg_temp.final_is('К after', ok, 50000, 0, 1000, 49000);

  -- ============ recost corrections: old purchase edited after completion; qty up; cancel ============
  insert into public.objects (client_id, address, name, price) values (c, 'R', 'R', 10000) returning id into orr;
  insert into public.items (name, unit_id) values ('Сітка', un) returning id into it;
  p2 := public.save_purchase(null, date '2026-10-01', it, 10, 100, '');
  u2 := public.save_usage(null, date '2026-10-02', orr, it, 2, '');
  perform public.complete_object(orr);
  perform pg_temp.final_is('R start', orr, 10000, 200, 0, 9800);
  -- old purchase price 100 → 150: usage cost 200 → 300 by recost_item → −100
  perform public.save_purchase(p2, date '2026-10-01', it, 10, 150, '');
  select count(*), sum(correction) into n, s from pg_temp.corrections(orr);
  perform pg_temp.eq('R purchase edit rows', n, 1);
  perform pg_temp.eq('R purchase edit', s, -100);
  if (select source from pg_temp.corrections(orr)) <> 'recost' then raise exception 'FAIL R source'; end if;
  -- qty 2 → 3 on the completed object (stock 8 left): user row (cost unchanged) + recost row 300 → 450
  perform public.save_usage(u2, date '2026-10-02', orr, it, 3, '');
  select count(*), sum(correction) into n, s from pg_temp.corrections(orr);
  perform pg_temp.eq('R qty up rows (no double count)', n, 2);
  perform pg_temp.eq('R qty up total', s, -250);
  select count(*) into n from public.operation_history where record_id = u2 and source = 'user';
  perform pg_temp.eq('R user qty row exists in history', n, 1);
  -- qty above stock → rejected (stock check works on completed objects too)
  begin
    perform public.save_usage(u2, date '2026-10-02', orr, it, 11, '');
    raise exception 'FAIL qty above stock';
  exception when check_violation then null; end;
  -- cancel the usage: + its current cost (450); recost afterwards adds nothing for it
  perform public.cancel_usage(u2, 'помилка');
  select count(*), sum(correction) into n, s from pg_temp.corrections(orr);
  perform pg_temp.eq('R cancel rows', n, 3);
  perform pg_temp.eq('R total after cancel', s, 200);
  perform pg_temp.final_is('R after', orr, 10000, 200, 0, 9800);
  -- another purchase edit later: the cancelled usage is not recosted → no new correction
  perform public.save_purchase(p2, date '2026-10-01', it, 10, 120, '');
  select count(*) into n from pg_temp.corrections(orr);
  perform pg_temp.eq('R no correction for cancelled usage', n, 3);

  -- ============ lock: what a completed object refuses ============
  begin
    insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 10, rent, oc);
    raise exception 'FAIL new expense on completed object';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.expenses (date, amount, category_name, object_id) values (public.kyiv_today(), 10, 'Разова', oc);
    raise exception 'FAIL new one-time expense on completed object';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set comment = 'інше' where id = e_rent;
    raise exception 'FAIL comment change';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set date = date '2026-10-11' where id = e_rent;
    raise exception 'FAIL date change';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set category_id = transport where id = e_rent;
    raise exception 'FAIL category change';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set category_id = null, category_name = 'Разова' where id = e_rent;
    raise exception 'FAIL switch to one-time';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set object_id = null where id = e_rent;
    raise exception 'FAIL move expense away from completed object';
  exception when insufficient_privilege then null; end;
  insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 10, rent, od) returning id into e_other;
  begin
    update public.expenses set object_id = oc where id = e_other;
    raise exception 'FAIL move expense onto completed object';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_usage(null, public.kyiv_today(), oc, plaster, 1, '');
    raise exception 'FAIL new usage on completed object';
  exception when foreign_key_violation then null; end;
  insert into public.items (name, unit_id) values ('Ще товар', un) returning id into it;
  perform public.save_purchase(null, date '2026-10-01', it, 5, 10, '');
  u2 := public.save_usage(null, date '2026-10-03', od, it, 1, '');
  begin
    perform public.save_usage(u2, date '2026-10-03', oc, it, 1, '');
    raise exception 'FAIL move usage onto completed object';
  exception when foreign_key_violation or insufficient_privilege then null; end;
  begin
    perform public.save_usage(u, date '2026-10-13', oc, plaster, 2, '');
    raise exception 'FAIL usage date change';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_usage(u, date '2026-10-12', oc, plaster, 2, 'коментар');
    raise exception 'FAIL usage comment change';
  exception when insufficient_privilege then null; end;
  -- allowed: payments and non-financial fields
  insert into public.client_payments (object_id, date, amount) values (oc, public.kyiv_today(), 30000);
  update public.objects set work_notes = 'Готово' where id = oc;
  -- price, status and final fields stay fixed
  begin
    update public.objects set price = 1 where id = oc;
    raise exception 'FAIL price changed after completion';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set status_id = (select id from public.object_statuses where not is_completed order by sort limit 1) where id = oc;
    raise exception 'FAIL status changed after completion';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set final_profit = 1 where id = oc;
    raise exception 'FAIL final_profit writable';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set completed_at = now() where id = oc;
    raise exception 'FAIL completed_at writable';
  exception when insufficient_privilege then null; end;
  perform pg_temp.final_is('Н at the end', oc, 100000, 1650, 3100, 95250);

  -- ============ complete_object refusals ============
  begin perform public.complete_object(oc);
    raise exception 'FAIL completed twice'; exception when check_violation then null; end;
  insert into public.objects (client_id, address, name) values (c, 'Без ціни', 'Без ціни') returning id into o_noprice;
  begin perform public.complete_object(o_noprice);
    raise exception 'FAIL completed without price'; exception when check_violation then null; end;
  insert into public.objects (client_id, address, name, price) values (c, 'Архів', 'Архів', 10) returning id into o_arch;
  update public.objects set archived_at = now() where id = o_arch;
  begin perform public.complete_object(o_arch);
    raise exception 'FAIL archived completed'; exception when check_violation then null; end;
  begin perform public.complete_object((select v from t_ids where k = 'b_object'));
    raise exception 'FAIL foreign object completed'; exception when foreign_key_violation then null; end;
  begin perform public.complete_object(gen_random_uuid());
    raise exception 'FAIL missing object completed'; exception when foreign_key_violation then null; end;

  -- ============ history time = real moment for every row of this transaction ============
  if exists (select 1 from public.operation_history where owner_id = '00000000-0000-4000-8000-0000000008a1'
             and changed_at <= tx_start) then
    raise exception 'FAIL history row with the transaction start time';
  end if;
end $$;

-- ===================== user B: cannot see A's objects or history =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000008b2","role":"authenticated"}', true);
do $$
begin
  if exists (select 1 from public.objects where id = (select v from t_ids where k = 'oc')) then
    raise exception 'FAIL B sees A object';
  end if;
  if exists (select 1 from public.operation_history where owner_id = '00000000-0000-4000-8000-0000000008a1') then
    raise exception 'FAIL B sees A history';
  end if;
  if (select completed_at from public.objects where id = (select v from t_ids where k = 'b_object')) is not null then
    raise exception 'FAIL B object changed';
  end if;
end $$;
reset role;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin perform public.complete_object(gen_random_uuid());
    raise exception 'FAIL anon completes object';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===================== privileges and structure =====================
do $$
begin
  if not has_function_privilege('authenticated', 'public.complete_object(uuid, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.complete_object(uuid, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.trg_completed_object_lock()', 'execute')
     or has_function_privilege('authenticated', 'public.trg_history_log()', 'execute') then
    raise exception 'FAIL function privileges';
  end if;
  if has_column_privilege('authenticated', 'public.objects', 'completed_at', 'update')
     or has_column_privilege('authenticated', 'public.objects', 'final_profit', 'update')
     or has_column_privilege('authenticated', 'public.objects', 'final_price', 'update')
     or has_table_privilege('authenticated', 'public.operation_history', 'insert') then
    raise exception 'FAIL protected columns writable';
  end if;
  if (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a
      on a.attrelid = d.adrelid and a.attnum = d.adnum
      where d.adrelid = 'public.operation_history'::regclass and a.attname = 'changed_at') <> 'clock_timestamp()' then
    raise exception 'FAIL changed_at default';
  end if;
  if (select count(*) from pg_trigger where tgname in ('expenses_completed_lock', 'usages_completed_lock')) <> 2 then
    raise exception 'FAIL lock triggers';
  end if;
end $$;

select 'stage6: all checks passed' as result;

rollback;
