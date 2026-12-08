-- Stage 8: historical stock value in the finance overview.
-- The overview shows stock at the end of a period as
--     (A) current items.stock_value − Σ stock movement of v_operations rows dated after the period
-- and the stock line «start + bought − to objects − sold = end» from the same rows.
-- Checked against two independent calculations after every edit / cancellation of old records:
--     (B) Σ stock movement of v_operations rows dated ≤ end;
--     (C) a FIFO replay written here from the base tables only (purchases.qty × unit_cost,
--         usages.qty, sale_items.qty; dates, «receipts first», seq) — it never reads stored costs,
--         items cache or recost_item.
-- Rule (plan v15, section 4): a change or cancellation counts at the business date of the record,
-- so a period is restated after an old record changes — the same rule as for money.
-- One transaction, always rolled back. Failures abort with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-00000000c8a1', 'authenticated', 'authenticated', 'stage8-stock@test.local');

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

/**
 * (C) FIFO replay up to the end of day d, from base tables only: a queue of batches (qty, value);
 * an outflow takes the oldest batch first, part of a batch at its remaining value per unit
 * (rounded to kopecks), the last units of a batch take all of its remaining value.
 */
create function pg_temp.replay(d date) returns numeric
language plpgsql as $$
declare
  it record; r record; bq numeric[]; bv numeric[]; i int; need numeric; take numeric; c numeric;
  total numeric := 0;
begin
  for it in select id from public.items loop
    bq := '{}'; bv := '{}';
    for r in
      select 0 as ord, p.date, p.seq, p.qty, round(p.qty * p.unit_cost, 2) as val
        from public.purchases p where p.item_id = it.id and p.cancelled_at is null and p.date <= d
      union all
      select 1, u.date, u.seq, u.qty, null from public.usages u
        where u.item_id = it.id and u.cancelled_at is null and u.date <= d
      union all
      select 1, s.date, si.seq, si.qty, null from public.sale_items si join public.sales s on s.id = si.sale_id
        where si.item_id = it.id and si.cancelled_at is null and s.cancelled_at is null and s.date <= d
      order by date, ord, seq
    loop
      if r.ord = 0 then
        bq := bq || r.qty; bv := bv || r.val;
      else
        need := r.qty;
        i := 1;
        while need > 0 loop
          if bq[i] > 0 then
            take := least(need, bq[i]);
            c := case when take = bq[i] then bv[i] else round(take * bv[i] / bq[i], 2) end;
            bq[i] := bq[i] - take; bv[i] := bv[i] - c; need := need - take;
          end if;
          i := i + 1;
        end loop;
      end if;
    end loop;
    total := total + coalesce((select sum(x) from unnest(bv) x), 0);
  end loop;
  return total;
end $$;

/** (B) Σ stock movement of v_operations up to d (not cancelled). */
create function pg_temp.upto(d date) returns numeric
language sql as $$
  select coalesce(sum(stock_in - stock_out_objects - stock_out_sales), 0)
  from public.v_operations where cancelled_at is null and date <= d
$$;

/** (A) What the overview computes: current cache − movement after d. */
create function pg_temp.overview(d date) returns numeric
language sql as $$
  select (select coalesce(sum(stock_value), 0) from public.items)
       - coalesce((select sum(stock_in - stock_out_objects - stock_out_sales)
                   from public.v_operations where cancelled_at is null and date > d), 0)
$$;

/** A = B = C at several period ends; returns the value at the given end for exact checks. */
create function pg_temp.check_stock(step text) returns void
language plpgsql as $$
declare d date; a numeric; b numeric; c numeric;
begin
  foreach d in array array[date '2026-09-30', date '2026-10-15', date '2026-10-31', date '2026-11-15', public.kyiv_today()] loop
    a := pg_temp.overview(d); b := pg_temp.upto(d); c := pg_temp.replay(d);
    if a is distinct from b or b is distinct from c then
      raise exception 'FAIL % at %: overview %, rows %, replay %', step, d, a, b, c;
    end if;
  end loop;
  -- the line «start + in − objects − sold = end» for October and November
  foreach d in array array[date '2026-10-31', date '2026-11-30'] loop
    perform pg_temp.eq(step || ' stock line ' || d,
      pg_temp.overview((date_trunc('month', d) - interval '1 day')::date)
        + (select coalesce(sum(stock_in - stock_out_objects - stock_out_sales), 0) from public.v_operations
             where cancelled_at is null and date between date_trunc('month', d)::date and d),
      pg_temp.overview(d));
  end loop;
end $$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.replay(date) to authenticated;
grant execute on function pg_temp.upto(date) to authenticated;
grant execute on function pg_temp.overview(date) to authenticated;
grant execute on function pg_temp.check_stock(text) to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000c8a1","role":"authenticated"}', true);

do $$
declare
  un uuid; c uuid; oa uuid; ok uuid; x uuid; y uuid;
  p1 uuid; p2 uuid; p3 uuid; py uuid; u1 uuid; u2 uuid; s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  oct_before numeric; n int;
begin
  perform public.ensure_starter_data();
  select id into un from public.units order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Активний', 'А', 50000) returning id into oa;
  insert into public.objects (client_id, address, name, price) values (c, 'Завершений', 'К', 50000) returning id into ok;
  insert into public.items (name, unit_id) values ('Клей', un) returning id into x;
  insert into public.items (name, unit_id) values ('Сітка', un) returning id into y;

  -- base history: X 10 × 100 (01.10) + 5 × 120 (10.10); used 4 on А (15.10), 2 on К (16.10); sold 3 (20.10);
  -- November: X 6 × 130 (05.11); Y 8 × 33,333 (01.10) — prices with 4 decimals → rounding paths
  p1 := public.save_purchase(null, date '2026-10-01', x, 10, 100, '');
  p2 := public.save_purchase(null, date '2026-10-10', x, 5, 120, '');
  py := public.save_purchase(null, date '2026-10-01', y, 8, 33.333, '');
  u1 := public.save_usage(null, date '2026-10-15', oa, x, 4, '');
  u2 := public.save_usage(null, date '2026-10-16', ok, x, 2, '');
  perform public.save_sale(s1, true, date '2026-10-20', null, '', 900, '',
    jsonb_build_array(jsonb_build_object('item_id', x, 'qty', 3, 'list_price', 300),
                      jsonb_build_object('item_id', y, 'qty', 3, 'list_price', 50)));
  p3 := public.save_purchase(null, date '2026-11-05', x, 6, 130, '');
  perform public.save_usage(null, date '2026-11-10', oa, y, 2, '');
  perform public.complete_object(ok);
  perform pg_temp.check_stock('base');
  -- exact numbers once: X Oct-end = 1600 − 4·106.67 − 2·106.67 − 3·106.67 … checked by replay; Y keeps 4 decimals
  perform pg_temp.eq('base stock today = cache', pg_temp.upto(public.kyiv_today()), (select sum(stock_value) from public.items));

  -- 1) October purchase cancelled in November: October is restated (as money is)
  oct_before := pg_temp.overview('2026-10-31');
  perform public.cancel_purchase(p2, 'помилка');
  perform pg_temp.check_stock('cancel old purchase');
  if pg_temp.overview('2026-10-31') >= oct_before then
    raise exception 'FAIL October not restated after cancelling its purchase';
  end if;
  perform pg_temp.eq('Oct money out restated',
    (select sum(money_out) from public.v_operations where cancelled_at is null and date between '2026-10-01' and '2026-10-31'),
    round(10 * 100, 2) + round(8 * 33.333, 2));

  -- 2) old purchase edited after the period → recost of later usages / sales (cost of all later records)
  perform public.save_purchase(p1, date '2026-10-01', x, 10, 90, '');
  perform pg_temp.check_stock('edit old purchase');
  -- the completed object's usage cost changed through recost → a correction row exists for it
  select count(*) into n from public.v_operations where kind = 'correction' and source_id = u2;
  if n < 1 then raise exception 'FAIL recost of completed usage gave no correction'; end if;

  -- 3) sale edited (qty 3 → 2, price) and then cancelled
  perform public.save_sale(s1, false, date '2026-10-20', null, '', 700, '',
    jsonb_build_array(jsonb_build_object('item_id', x, 'qty', 2, 'list_price', 300),
                      jsonb_build_object('item_id', y, 'qty', 3, 'list_price', 50)));
  perform pg_temp.check_stock('edit sale');
  -- a line removed while editing (stays in history with cancelled_at) leaves stock and the sale cost
  perform public.save_sale(s1, false, date '2026-10-20', null, '', 600, '',
    jsonb_build_array(jsonb_build_object('item_id', x, 'qty', 2, 'list_price', 300)));
  perform pg_temp.check_stock('remove sale line');
  perform pg_temp.eq('sale cost = active lines only',
    (select stock_out_sales from public.v_operations where id = s1),
    (select sum(cost) from public.sale_items where sale_id = s1 and cancelled_at is null));
  perform public.save_sale(s2, true, date '2026-11-12', null, '', 400, '',
    jsonb_build_array(jsonb_build_object('item_id', x, 'qty', 2, 'list_price', 200)));
  perform pg_temp.check_stock('new sale');
  perform public.cancel_sale(s1, 'повернули гроші');
  perform pg_temp.check_stock('cancel sale');

  -- 4) usage edited (4 → 5) and cancelled; usage of the completed object edited (2 → 1)
  perform public.save_usage(u1, date '2026-10-15', oa, x, 5, '');
  perform pg_temp.check_stock('edit usage');
  perform public.save_usage(u2, date '2026-10-16', ok, x, 1, '');
  perform pg_temp.check_stock('edit completed usage');
  perform public.cancel_usage(u1, 'не використали');
  perform pg_temp.check_stock('cancel usage');

  -- 5) old purchase edited again (date moved earlier, qty and price) → recost of everything after it
  perform public.save_purchase(p1, date '2026-09-20', x, 12, 95.5, '');
  perform pg_temp.check_stock('edit old purchase date / qty / price');
  perform public.cancel_purchase(p3, 'помилка');
  perform pg_temp.check_stock('cancel November purchase');

  -- after all of this the cache still equals the sum of all rows
  perform pg_temp.eq('final cache = rows', pg_temp.upto(public.kyiv_today()), (select sum(stock_value) from public.items));
end $$;

reset role;
select 'stage8 stock history: all checks passed' as result;

rollback;
