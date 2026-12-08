-- Price correction of a completed object (migration 20261130153409) + payments after completion.
-- The final snapshot never changes; a price change is a correction in the month of the change
-- (profit = new − old), counted once in v_operations. Payments after completion move money only.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000009a1', 'authenticated', 'authenticated', 'price-a@test.local'),
  ('00000000-0000-4000-8000-0000000009b2', 'authenticated', 'authenticated', 'price-b@test.local');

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

-- ===================== user B: an object A must not touch =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009b2","role":"authenticated"}', true);
do $$
declare c uuid; o uuid;
begin
  perform public.ensure_starter_data();
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Б', 'Б', 1000) returning id into o;
  perform public.complete_object(o);
  insert into t_ids values ('b_object', o);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000009a1","role":"authenticated"}', true);

do $$
declare
  c uuid; o uuid; o_active uuid; o_arch uuid; rent uuid; rec record; done_at timestamptz;
  n int; s numeric; v_status uuid;
begin
  perform public.ensure_starter_data();
  select id into rent from public.expense_categories where name = 'Оренда';
  insert into public.clients (name) values ('Клієнт') returning id into c;

  -- 120 000 by mistake (should be 12 000); expense 1 000; payment 5 000; completed
  insert into public.objects (client_id, address, name, price) values (c, 'О', 'О', 120000) returning id into o;
  insert into public.expenses (date, amount, category_id, object_id) values (date '2026-10-10', 1000, rent, o);
  insert into public.client_payments (object_id, date, amount) values (o, date '2026-10-05', 5000);
  perform public.complete_object(o);
  select * into rec from public.objects where id = o;
  done_at := rec.completed_at;
  v_status := rec.status_id;
  perform pg_temp.eq('final_profit at completion', rec.final_profit, 119000);

  -- the price of a completed object still cannot be changed directly
  begin
    update public.objects set price = 12000 where id = o;
    raise exception 'FAIL direct price change after completion';
  exception when insufficient_privilege then null; end;

  -- correction 120 000 → 12 000
  perform public.correct_completed_price(o, 12000);
  select * into rec from public.objects where id = o;
  perform pg_temp.eq('price corrected', rec.price, 12000);
  perform pg_temp.eq('final_price unchanged', rec.final_price, 120000);
  perform pg_temp.eq('final_profit unchanged', rec.final_profit, 119000);
  if rec.completed_at is distinct from done_at or rec.status_id is distinct from v_status then
    raise exception 'FAIL completion or status changed';
  end if;

  -- history: old, new, real moment after completion
  select count(*) into n from public.operation_history
    where table_name = 'objects' and record_id = o and action = 'update'
      and (old_values ->> 'price')::numeric = 120000 and (new_values ->> 'price')::numeric = 12000
      and changed_at > done_at;
  perform pg_temp.eq('history row', n, 1);

  -- v_operations: one correction row −108 000 (month of the change), revenue 0
  select count(*), sum(profit) into n, s from public.v_operations
    where kind = 'correction' and object_id = o and source_table = 'objects';
  perform pg_temp.eq('price correction rows', n, 1);
  perform pg_temp.eq('price correction profit', s, -108000);
  select * into rec from public.v_operations where kind = 'correction' and object_id = o;
  perform pg_temp.eq('correction revenue', rec.revenue, 0);
  perform pg_temp.eq('correction old', rec.old_value, 120000);
  perform pg_temp.eq('correction new', rec.new_value, 12000);
  if rec.date <> (clock_timestamp() at time zone 'Europe/Kyiv')::date then
    raise exception 'FAIL correction date is not the Kyiv day of the change';
  end if;
  -- completion row keeps the snapshot (old month stays as it was)
  perform pg_temp.eq('completion row profit', (select profit from public.v_operations where kind = 'completion' and object_id = o), 119000);
  -- business profit of the object = new price − costs: counted once
  perform pg_temp.eq('object profit total', (select sum(profit) from public.v_operations where object_id = o and cancelled_at is null), 11000);

  -- same price, empty, negative: rejected
  begin perform public.correct_completed_price(o, 12000);
    raise exception 'FAIL same price accepted';
  exception when check_violation then null; end;
  begin perform public.correct_completed_price(o, null);
    raise exception 'FAIL empty price accepted';
  exception when check_violation then null; end;
  begin perform public.correct_completed_price(o, -1);
    raise exception 'FAIL negative price accepted';
  exception when check_violation then null; end;

  -- second correction 12 000 → 15 000: +3 000; the object total follows the current price
  perform public.correct_completed_price(o, 15000);
  select count(*), sum(profit) into n, s from public.v_operations
    where kind = 'correction' and object_id = o and source_table = 'objects';
  perform pg_temp.eq('two price corrections', n, 2);
  perform pg_temp.eq('price corrections total', s, -105000);
  perform pg_temp.eq('object profit after 2nd', (select sum(profit) from public.v_operations where object_id = o and cancelled_at is null), 14000);

  -- payments after completion: allowed, money only, no profit
  insert into public.client_payments (object_id, date, amount) values (o, (clock_timestamp() at time zone 'Europe/Kyiv')::date, 7000);
  perform pg_temp.eq('payments money in', (select sum(money_in) from public.v_operations where kind = 'payment' and object_id = o), 12000);
  perform pg_temp.eq('payments no profit', (select sum(profit) from public.v_operations where kind = 'payment' and object_id = o), 0);
  perform pg_temp.eq('profit unchanged by payment', (select sum(profit) from public.v_operations where object_id = o and cancelled_at is null), 14000);
  perform pg_temp.eq('final_profit unchanged by payment', (select final_profit from public.objects where id = o), 119000);

  -- active object: use the form, not the correction
  insert into public.objects (client_id, address, name, price) values (c, 'А', 'А', 5000) returning id into o_active;
  begin perform public.correct_completed_price(o_active, 6000);
    raise exception 'FAIL correction of an active object';
  exception when check_violation then null; end;

  -- archived completed object: rejected
  insert into public.objects (client_id, address, name, price) values (c, 'Арх', 'Арх', 5000) returning id into o_arch;
  perform public.complete_object(o_arch);
  update public.objects set archived_at = now() where id = o_arch;
  begin perform public.correct_completed_price(o_arch, 6000);
    raise exception 'FAIL correction of an archived object';
  exception when check_violation then null; end;

  -- someone else's object: not found
  begin perform public.correct_completed_price((select v from t_ids where k = 'b_object'), 1);
    raise exception 'FAIL correction of another owner''s object';
  exception when foreign_key_violation then null; end;

  -- no way back to work
  begin
    update public.objects set completed_at = null where id = o;
    raise exception 'FAIL completion undone';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- B's object untouched
do $$
begin
  perform pg_temp.eq('B price', (select price from public.objects where id = (select v from t_ids where k = 'b_object')), 1000);
end $$;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin perform public.correct_completed_price(gen_random_uuid(), 1);
    raise exception 'FAIL anon corrects price';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===================== privileges =====================
do $$
begin
  if not has_function_privilege('authenticated', 'public.correct_completed_price(uuid, numeric)', 'execute')
     or has_function_privilege('anon', 'public.correct_completed_price(uuid, numeric)', 'execute')
     or has_table_privilege('authenticated', 'public.operation_history', 'insert') then
    raise exception 'FAIL privileges';
  end if;
end $$;

select 'price_correction: all checks passed' as result;

rollback;
