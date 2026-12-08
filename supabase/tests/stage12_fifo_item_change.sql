-- Changing the item of an existing purchase (fix 20261205180656): works whichever of the two items
-- has the smaller id (save_purchase rebuilds both in id order), and a rejected change leaves
-- everything exactly as it was. One transaction, always rolled back. Failures abort with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000012a1', 'authenticated', 'authenticated', 'stage12-a@test.local');

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;

/** Everything the stock engine keeps for the given items: cache, batches, allocations, costs. */
create function pg_temp.state(p_items uuid[]) returns jsonb
language sql as $$
  select jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_array(i.id, i.stock_qty, i.stock_value, i.avg_cost) order by i.id)
              from public.items i where i.id = any (p_items)),
    'batches', (select coalesce(jsonb_agg(jsonb_build_array(l.item_id, l.purchase_id, l.qty, l.value,
                  l.remaining_qty, l.remaining_value) order by l.purchase_id), '[]')
                from public.stock_layers l where l.item_id = any (p_items)),
    'allocations', (select coalesce(jsonb_agg(jsonb_build_array(l.purchase_id, a.item_id, a.usage_id, a.qty, a.value)
                      order by l.purchase_id, a.usage_id), '[]')
                    from public.stock_allocations a join public.stock_layers l on l.id = a.layer_id
                    where a.item_id = any (p_items)),
    'purchases', (select jsonb_agg(jsonb_build_array(p.id, p.item_id, p.qty, p.unit_cost) order by p.id)
                  from public.purchases p where p.item_id = any (p_items)),
    'usages', (select coalesce(jsonb_agg(jsonb_build_array(u.id, u.item_id, u.qty, u.total_cost) order by u.id), '[]')
               from public.usages u where u.item_id = any (p_items)),
    'history', (select count(*) from public.operation_history h
                where h.record_id in (select p.id from public.purchases p where p.item_id = any (p_items)))
  )
$$;

/** One batch per active purchase, under the purchase's own item; the cache equals the batches. */
create function pg_temp.consistent(label text, p_items uuid[]) returns void
language plpgsql as $$
declare n int;
begin
  select count(*) into n from public.purchases p
    where p.item_id = any (p_items) and p.cancelled_at is null
      and (select count(*) from public.stock_layers l where l.purchase_id = p.id and l.item_id = p.item_id) <> 1;
  perform pg_temp.eq(label || ': one batch per purchase under its item', n, 0);
  select count(*) into n from public.stock_layers l join public.purchases p on p.id = l.purchase_id
    where p.item_id = any (p_items) and l.item_id <> p.item_id;
  perform pg_temp.eq(label || ': no batch left under another item', n, 0);
  select count(*) into n from public.items i where i.id = any (p_items)
    and (i.stock_qty <> coalesce((select sum(remaining_qty) from public.stock_layers l where l.item_id = i.id), 0)
      or i.stock_value <> coalesce((select sum(remaining_value) from public.stock_layers l where l.item_id = i.id), 0));
  perform pg_temp.eq(label || ': cache = batches', n, 0);
end $$;

grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;
grant execute on function pg_temp.state(uuid[]) to authenticated;
grant execute on function pg_temp.consistent(text, uuid[]) to authenticated;

-- starter data of the user (units) — as the user
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000012a1","role":"authenticated"}', true);
select public.ensure_starter_data();
reset role;

-- items with fixed ids, so the order of the two items is known (created as the database owner)
insert into public.items (id, owner_id, name, unit_id)
select v.id::uuid, '00000000-0000-4000-8000-0000000012a1', v.name,
  (select id from public.units where owner_id = '00000000-0000-4000-8000-0000000012a1' order by sort, name limit 1)
from (values
  -- A: old < new (the old item is rebuilt first)
  ('00000000-0000-4000-8000-00000000a001', 'A старий'), ('00000000-0000-4000-8000-00000000a002', 'A новий'),
  -- B: old > new (the new item is rebuilt first — failed before the fix)
  ('00000000-0000-4000-8000-00000000b002', 'B старий'), ('00000000-0000-4000-8000-00000000b001', 'B новий'),
  -- C / D: a rejected change in both orders
  ('00000000-0000-4000-8000-00000000c001', 'C старий'), ('00000000-0000-4000-8000-00000000c002', 'C новий'),
  ('00000000-0000-4000-8000-00000000d002', 'D старий'), ('00000000-0000-4000-8000-00000000d001', 'D новий')
) v(id, name);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000012a1","role":"authenticated"}', true);

do $$
declare
  c uuid; o uuid; p uuid; u uuid; ord text; old_it uuid; new_it uuid; before jsonb; n int;
begin
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'Об''єкт', 'Об''єкт', 1000)
    returning id into o;

  -- ============ the change works in both orders ============
  foreach ord in array array['A', 'B'] loop
    if ord = 'A' then
      old_it := '00000000-0000-4000-8000-00000000a001'; new_it := '00000000-0000-4000-8000-00000000a002';
    else
      old_it := '00000000-0000-4000-8000-00000000b002'; new_it := '00000000-0000-4000-8000-00000000b001';
    end if;
    -- the new item already has its own batch and a usage
    perform public.save_purchase(null, date '2026-11-01', new_it, 5, 30, '');
    u := public.save_usage(null, date '2026-11-03', o, new_it, 2, '');
    perform pg_temp.eq(ord || ' usage before', (select total_cost from public.usages where id = u), 60);
    p := public.save_purchase(null, date '2026-10-20', old_it, 10, 25, 'не той товар');

    -- the wrong item was chosen: move the purchase to the new item
    perform public.save_purchase(p, date '2026-10-20', new_it, 10, 25, 'не той товар');

    perform pg_temp.eq(ord || ' purchase moved', (select count(*) from public.purchases where id = p and item_id = new_it), 1);
    perform pg_temp.eq(ord || ' old item empty qty', (select stock_qty from public.items where id = old_it), 0);
    perform pg_temp.eq(ord || ' old item empty value', (select stock_value from public.items where id = old_it), 0);
    perform pg_temp.eq(ord || ' new item qty', (select stock_qty from public.items where id = new_it), 13);
    -- FIFO: the moved purchase (20.10) is now the oldest batch of the new item → the usage takes it
    perform pg_temp.eq(ord || ' usage after (oldest batch)', (select total_cost from public.usages where id = u), 50);
    perform pg_temp.eq(ord || ' new item value', (select stock_value from public.items where id = new_it), 350);  -- 8 × 25 + 5 × 30
    perform pg_temp.consistent(ord, array[old_it, new_it]);
    select count(*) into n from public.operation_history
      where record_id = p and action = 'update' and source = 'user';
    perform pg_temp.eq(ord || ' one history row for the change', n, 1);

    -- and back again
    perform public.save_purchase(p, date '2026-10-20', old_it, 10, 25, 'не той товар');
    perform pg_temp.eq(ord || ' back: old item qty', (select stock_qty from public.items where id = old_it), 10);
    perform pg_temp.eq(ord || ' back: usage', (select total_cost from public.usages where id = u), 60);
    perform pg_temp.consistent(ord || ' back', array[old_it, new_it]);
  end loop;

  -- ============ a rejected change leaves everything exactly as it was (both orders) ============
  foreach ord in array array['C', 'D'] loop
    if ord = 'C' then
      old_it := '00000000-0000-4000-8000-00000000c001'; new_it := '00000000-0000-4000-8000-00000000c002';
    else
      old_it := '00000000-0000-4000-8000-00000000d002'; new_it := '00000000-0000-4000-8000-00000000d001';
    end if;
    p := public.save_purchase(null, date '2026-11-01', old_it, 10, 25, '');
    perform public.save_purchase(null, date '2026-11-01', new_it, 5, 30, '');
    -- the old item's purchase is already used: moving it away would leave the old item short
    u := public.save_usage(null, date '2026-11-02', o, old_it, 4, '');
    before := pg_temp.state(array[old_it, new_it]);
    begin
      perform public.save_purchase(p, date '2026-11-01', new_it, 10, 25, '');
      raise exception 'FAIL % change accepted although the old item would be short', ord;
    exception when check_violation then
      if sqlerrm not like 'Не вистачає товару «' || ord || ' старий»%' then
        raise exception 'FAIL % message: %', ord, sqlerrm;
      end if;
    end;
    if pg_temp.state(array[old_it, new_it]) is distinct from before then
      raise exception 'FAIL % rejected change left traces: % → %', ord, before, pg_temp.state(array[old_it, new_it]);
    end if;
    perform pg_temp.consistent(ord || ' after rejection', array[old_it, new_it]);
  end loop;
end $$;

select 'stage12: all checks passed' as result;

rollback;
