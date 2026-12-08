-- One item on one object as several separate usage records (migration 20261205114543).
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000010a1', 'authenticated', 'authenticated', 'stage10-a@test.local');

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

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.fails(text, text, text) to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000010a1","role":"authenticated"}', true);

do $$
declare
  un uuid; c uuid; o uuid; x uuid; u1 uuid; u2 uuid; r record; n int; fp numeric;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт', 'Об''єкт', 1000)
    returning id into o;
  insert into public.items (name, unit_id) values ('Балон', un) returning id into x;
  perform public.save_purchase(null, date '2026-11-01', x, 10, 100, '');
  perform public.save_purchase(null, date '2026-11-03', x, 10, 130, '');

  -- two separate records of the same item on the same object
  u1 := public.save_usage(null, date '2026-11-02', o, x, 1.5, 'перший');
  u2 := public.save_usage(null, date '2026-11-04', o, x, 1.5, 'другий');
  if u1 = u2 then raise exception 'FAIL same record'; end if;
  select count(*) into n from public.usages where object_id = o and item_id = x and cancelled_at is null;
  perform pg_temp.eq('two active records', n, 2);

  -- FIFO by date: both take the oldest batch (01.11, 100): 1.5 × 100 = 150 each
  perform pg_temp.eq('u1 cost', (select total_cost from public.usages where id = u1), 150);
  perform pg_temp.eq('u2 cost', (select total_cost from public.usages where id = u2), 150);
  perform pg_temp.eq('stock qty', (select stock_qty from public.items where id = x), 17);
  perform pg_temp.eq('stock value', (select stock_value from public.items where id = x), 2000);

  -- object sums add up both records
  perform pg_temp.eq('object materials', (select materials_total from public.v_object_summary where id = o), 300);
  select * into r from public.v_object_plan_vs_fact where object_id = o and kind = 'material' and key = x::text;
  perform pg_temp.eq('plan vs fact qty', r.fact_qty, 3);
  perform pg_temp.eq('plan vs fact amount', r.fact_amount, 300);
  select count(*) into n from public.v_stock_history where item_id = x and kind = 'usage';
  perform pg_temp.eq('two history rows', n, 2);
  select count(*) into n from public.v_operations where item_id = x and kind = 'usage';
  perform pg_temp.eq('two finance rows', n, 2);

  -- changing one record does not touch the other
  perform public.save_usage(u2, date '2026-11-04', o, x, 2, 'другий');
  perform pg_temp.eq('u1 cost after u2 change', (select total_cost from public.usages where id = u1), 150);
  perform pg_temp.eq('u1 qty after u2 change', (select qty from public.usages where id = u1), 1.5);
  perform pg_temp.eq('stock after u2 change', (select stock_qty from public.items where id = x), 16.5);

  -- cancelling one record returns only its quantity
  perform public.cancel_usage(u1, 'помилка');
  perform pg_temp.eq('stock after u1 cancel', (select stock_qty from public.items where id = x), 18);
  perform pg_temp.eq('u2 still active', (select count(*) from public.usages where id = u2 and cancelled_at is null), 1);

  -- completed object: no new records; changing one record's qty → correction for that record only
  u1 := public.save_usage(null, date '2026-11-05', o, x, 1, 'третій');
  perform public.complete_object(o);
  select final_profit into fp from public.objects where id = o;
  perform pg_temp.fails('no new record on a completed object',
    format('select public.save_usage(null, date %L, %L, %L, 1, %L)', '2026-11-06', o, x, ''),
    'Матеріали записуються лише на активний%');
  perform public.save_usage(u1, date '2026-11-05', o, x, 0.5, 'третій');
  select count(*) into n from public.v_operations where kind = 'correction' and object_id = o;
  perform pg_temp.eq('one correction row', n, 1);
  perform pg_temp.eq('final profit fixed', (select final_profit from public.objects where id = o), fp);
end $$;

select 'stage10: all checks passed' as result;

rollback;
