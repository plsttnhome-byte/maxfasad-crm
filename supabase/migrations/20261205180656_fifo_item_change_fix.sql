-- Fix for the FIFO engine (migration 20261205140053, already applied — not edited):
-- changing the item of an existing purchase failed with «stock_layers_purchase_id_key» when the NEW
-- item was rebuilt before the old one (save_purchase rebuilds both, in the order of their ids).
-- recost_item now first removes the stale batch of a record that moved to this item; nothing else
-- in the engine changes (same FIFO by date, same fixed hand-entered sums, same checks).

create or replace function public.recost_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  it record;
  r record;
  l record;
  unit_name text;
  q numeric(14, 3) := 0;      -- running stock quantity
  v numeric(14, 2) := 0;      -- running stock value
  last_avg numeric(14, 4);
  last_price numeric(14, 4);
  need numeric(14, 3);
  take numeric(14, 3);
  val numeric(14, 2);
  out_cost numeric(14, 2);
  m numeric(14, 2);
  d numeric(14, 2);
  w_sum numeric;
  q_sum numeric;
  by_value boolean;
  total_k bigint;
  rest_k bigint;
begin
  select * into it from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Товар не знайдено' using errcode = '23503';
  end if;
  select u.name into unit_name from public.units u where u.id = it.unit_id;

  perform set_config('app.change_source', 'recost', true);

  -- batches and allocations are derived data: rebuilt from the active records every time
  delete from public.stock_revaluations where item_id = p_item_id;
  delete from public.stock_allocations where item_id = p_item_id;
  delete from public.stock_layers where item_id = p_item_id;

  -- A record moved to this item from another one (the item of a purchase was changed): its batch
  -- still sits under the previous item. Remove it here (allocations / revaluations on it cascade);
  -- the previous item is rebuilt in the same save, so the order of the two items no longer matters.
  delete from public.stock_layers sl
  where sl.item_id <> p_item_id
    and (sl.purchase_id in (select p.id from public.purchases p where p.item_id = p_item_id)
      or sl.adjustment_id in (select a.id from public.stock_adjustments a where a.item_id = p_item_id));

  for r in
    select 0 as ord, 'purchase'::text as kind, p.id, p.owner_id, p.date, p.seq, p.qty,
           p.unit_cost, null::numeric as old_cost
      from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select 0, 'surplus', a.id, a.owner_id, a.date, a.seq, a.qty, a.fallback_unit_cost, a.total_cost
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.qty > 0
    union all
    select 1, 'usage', u.id, u.owner_id, u.date, u.seq, u.qty, null, u.total_cost
      from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select 1, 'sale', si.id, si.owner_id, s.date, si.seq, si.qty, null, si.cost
      from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    union all
    select 1, 'writeoff', a.id, a.owner_id, a.date, a.seq, -a.qty, null, a.total_cost
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.qty < 0
    order by date, ord, seq
  loop
    if r.kind = 'purchase' then
      val := round(r.qty * r.unit_cost, 2);
      insert into public.stock_layers
        (owner_id, item_id, purchase_id, date, seq, qty, value, remaining_qty, remaining_value)
      values (r.owner_id, p_item_id, r.id, r.date, r.seq, r.qty, val, r.qty, val);
      q := q + r.qty;
      v := v + val;
      last_price := r.unit_cost;

    elsif r.kind = 'surplus' then
      -- the value entered for the surplus; never an average or a purchase price
      val := coalesce(r.old_cost, round(r.qty * r.unit_cost, 2));
      if val is null then
        raise exception 'Вкажіть вартість одиниці для надлишку «%»', it.name using errcode = '23514';
      end if;
      insert into public.stock_layers
        (owner_id, item_id, adjustment_id, date, seq, qty, value, remaining_qty, remaining_value)
      values (r.owner_id, p_item_id, r.id, r.date, r.seq, r.qty, val, r.qty, val);
      if r.old_cost is distinct from val then
        update public.stock_adjustments set total_cost = val where id = r.id;
      end if;
      q := q + r.qty;
      v := v + val;

    else
      if r.qty > q then
        raise exception 'Не вистачає товару «%»: на % було б % %, а списується %',
          it.name, to_char(r.date, 'DD.MM.YYYY'),
          replace(trim_scale(q)::text, '.', ','), unit_name,
          replace(trim_scale(r.qty)::text, '.', ',')
          using errcode = '23514';
      end if;

      -- FIFO: the oldest batch first; all batches here are dated on or before the record
      need := r.qty;
      out_cost := 0;
      for l in
        select sl.id, sl.remaining_qty, sl.remaining_value from public.stock_layers sl
        where sl.item_id = p_item_id and sl.remaining_qty > 0
        order by sl.date, sl.seq
      loop
        take := least(need, l.remaining_qty);
        val := case when take = l.remaining_qty then l.remaining_value
                    else round(take * l.remaining_value / l.remaining_qty, 2) end;
        insert into public.stock_allocations
          (owner_id, item_id, layer_id, usage_id, sale_item_id, adjustment_id, qty, value)
        values (r.owner_id, p_item_id, l.id,
          case when r.kind = 'usage' then r.id end,
          case when r.kind = 'sale' then r.id end,
          case when r.kind = 'writeoff' then r.id end,
          take, val);
        update public.stock_layers
          set remaining_qty = remaining_qty - take, remaining_value = remaining_value - val
          where id = l.id;
        out_cost := out_cost + val;
        need := need - take;
        exit when need = 0;
      end loop;
      q := q - r.qty;

      if r.kind = 'usage' then
        v := v - out_cost;
        if r.old_cost is distinct from out_cost then
          update public.usages set total_cost = out_cost where id = r.id;
        end if;
      elsif r.kind = 'sale' then
        v := v - out_cost;
        if r.old_cost is distinct from out_cost then
          update public.sale_items set cost = out_cost where id = r.id;
        end if;
      else
        -- damaged / lost / shortage: the entered sum stays; the difference goes to the remaining batches
        m := coalesce(r.old_cost, out_cost);
        if r.old_cost is null then
          update public.stock_adjustments set total_cost = m where id = r.id;
        end if;
        d := m - out_cost;
        if d <> 0 then
          select coalesce(sum(remaining_value), 0), coalesce(sum(remaining_qty), 0)
            into w_sum, q_sum
            from public.stock_layers where item_id = p_item_id and remaining_qty > 0;
          if q_sum = 0 then
            raise exception 'Списується весь залишок «%» (%): сума має дорівнювати вартості на складі — % грн',
              it.name, to_char(r.date, 'DD.MM.YYYY'),
              replace(to_char(out_cost, 'FM999999999990.00'), '.', ',') using errcode = '23514';
          end if;
          if d > w_sum then
            raise exception 'Сума списання «%» (%) більша за вартість товару на складі — % грн',
              it.name, to_char(r.date, 'DD.MM.YYYY'),
              replace(to_char(out_cost + w_sum, 'FM999999999990.00'), '.', ',') using errcode = '23514';
          end if;
          by_value := w_sum > 0;
          total_k := round(d * 100);
          select total_k - coalesce(sum(trunc(total_k * x.w / x.w_all)), 0) into rest_k
            from (
              select case when by_value then sl.remaining_value else sl.remaining_qty end as w,
                     case when by_value then w_sum else q_sum end as w_all
              from public.stock_layers sl where sl.item_id = p_item_id and sl.remaining_qty > 0
            ) x;
          insert into public.stock_revaluations (owner_id, item_id, adjustment_id, layer_id, amount)
          select r.owner_id, p_item_id, r.id, y.id,
                 -((y.base + case when y.rn <= abs(rest_k) then sign(rest_k) else 0 end)::numeric / 100)
          from (
            select x.id, trunc(total_k * x.w / x.w_all)::bigint as base,
                   row_number() over (
                     order by abs(total_k * x.w / x.w_all - trunc(total_k * x.w / x.w_all)) desc,
                              x.date, x.seq) as rn
            from (
              select sl.id, sl.date, sl.seq,
                     case when by_value then sl.remaining_value else sl.remaining_qty end as w,
                     case when by_value then w_sum else q_sum end as w_all
              from public.stock_layers sl where sl.item_id = p_item_id and sl.remaining_qty > 0
            ) x
          ) y
          where y.base + case when y.rn <= abs(rest_k) then sign(rest_k) else 0 end <> 0;
          update public.stock_layers sl set remaining_value = sl.remaining_value + rv.amount
            from public.stock_revaluations rv
            where rv.adjustment_id = r.id and rv.layer_id = sl.id;
        end if;
        v := v - m;
      end if;
    end if;

    if q > 0 then
      last_avg := round(v / q, 4);
    end if;
  end loop;

  -- the cache must match the batches exactly
  if (select coalesce(sum(remaining_qty), 0) from public.stock_layers where item_id = p_item_id) <> q
     or (select coalesce(sum(remaining_value), 0) from public.stock_layers where item_id = p_item_id) <> v then
    raise exception 'Внутрішня помилка складу «%»: партії не збігаються із залишком', it.name
      using errcode = 'XX000';
  end if;

  update public.items set
    stock_qty = q,
    stock_value = v,
    avg_cost = coalesce(last_avg, it.avg_cost),
    last_purchase_price = coalesce(last_price, it.last_purchase_price)
  where id = p_item_id;

  perform set_config('app.change_source', '', true);
end;
$$;

revoke all on function public.recost_item(uuid) from public, anon, authenticated;
