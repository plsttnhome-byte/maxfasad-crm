-- The price a count's SURPLUS was valued at is for the surplus only (agreed with the owner, 07.12.2026).
--
-- Problem: a count has one price column (unit_cost). It was used both as the surplus price and as the
-- hand price of a shortage. Max counts everything he sees, a purchase is not entered yet → the count
-- shows a surplus and he enters a price for it. When he later enters the forgotten purchase, the
-- surplus becomes a shortage — and the surplus price silently became the shortage's hand price
-- (value and stock value then depend on the order of entering; quantities were right).
--
-- Fix: price_for_surplus_only. A price entered while the count is a surplus prices the surplus only;
-- the shortage is always by FIFO then. A hand price entered for a shortage stays a hand price (and,
-- as agreed before, also prices a surplus if the count turns into one). Nothing else changes: FIFO,
-- the order of records, the checks, history, money and profit rules.
--
-- Existing data: an active count gets the flag when its price was entered for a surplus — it is a
-- surplus now, or it was one when saved (the first history row) and the price has not been changed
-- since. Cancelled counts are not touched. The history triggers are paused for this one update so no
-- history row and no updated_at change appear (the visible values do not change). Then every item with
-- a flagged count is rebuilt and the balance is checked.

alter table public.stock_adjustments
  add column price_for_surplus_only boolean not null default false;
comment on column public.stock_adjustments.price_for_surplus_only is
  'Count only: unit_cost was entered for a surplus — a shortage of this count is priced by FIFO.';

alter table public.stock_adjustments disable trigger stock_adjustments_history;
alter table public.stock_adjustments disable trigger stock_adjustments_updated_at;
update public.stock_adjustments a
  set price_for_surplus_only = true
  where a.reason = 'count'
    and a.cancelled_at is null
    and a.unit_cost is not null
    and (
      a.qty > 0
      or (
        coalesce((
          select (h.old_values ->> 'qty')::numeric
          from public.operation_history h
          where h.table_name = 'stock_adjustments' and h.record_id = a.id
          order by h.changed_at
          limit 1
        ), a.qty) > 0
        and not exists (
          select 1 from public.operation_history h
          where h.table_name = 'stock_adjustments' and h.record_id = a.id
            and (h.old_values -> 'unit_cost') is distinct from (h.new_values -> 'unit_cost')
        )
      )
    );
alter table public.stock_adjustments enable trigger stock_adjustments_updated_at;
alter table public.stock_adjustments enable trigger stock_adjustments_history;

-- ---------------------------------------------------------------------------
-- recost_item: the same engine; a surplus-only price never prices a shortage
-- ---------------------------------------------------------------------------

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
  delta numeric(14, 3);
  is_out boolean;
  out_qty numeric(14, 3);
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

  -- a record moved to this item from another one (the item of a purchase was changed): its batch
  -- still sits under the previous item (see 20261205180656)
  delete from public.stock_layers sl
  where sl.item_id <> p_item_id
    and (sl.purchase_id in (select p.id from public.purchases p where p.item_id = p_item_id)
      or sl.adjustment_id in (select a.id from public.stock_adjustments a where a.item_id = p_item_id));

  -- ord = base (receipts 0, outflows 1, count 2) + 3 × counts of the same day saved before the record
  for r in
    select y.* from (
    select x.*, x.base_ord + 3 * (
             select count(*) from public.stock_adjustments c
             where c.item_id = p_item_id and c.reason = 'count' and c.cancelled_at is null
               and c.date = x.date and c.seq < x.seq)::int as ord
    from (
    select 0 as base_ord, 'purchase'::text as kind, p.id, p.owner_id, p.date, p.seq, p.qty,
           p.unit_cost, null::numeric as old_cost, null::numeric as old_qty, false as surplus_only
      from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select 1, 'usage', u.id, u.owner_id, u.date, u.seq, u.qty, null, u.total_cost, null, false
      from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select 1, 'sale', si.id, si.owner_id, s.date, si.seq, si.qty, null, si.cost, null, false
      from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    union all
    -- write-off (old damaged / lost included): a fixed quantity
    select 1, 'writeoff', a.id, a.owner_id, a.date, a.seq, -a.qty, a.unit_cost, a.total_cost, a.qty, false
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.reason <> 'count'
    union all
    -- count: the counted quantity at the moment it was saved
    select 2, 'count', a.id, a.owner_id, a.date, a.seq, a.counted_qty, a.unit_cost, a.total_cost, a.qty,
           a.price_for_surplus_only
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.reason = 'count'
    ) x
    ) y
    order by y.date, y.ord, y.seq
  loop
    is_out := false;

    if r.kind = 'purchase' then
      val := round(r.qty * r.unit_cost, 2);
      insert into public.stock_layers
        (owner_id, item_id, purchase_id, date, ord, seq, qty, value, remaining_qty, remaining_value)
      values (r.owner_id, p_item_id, r.id, r.date, r.ord, r.seq, r.qty, val, r.qty, val);
      q := q + r.qty;
      v := v + val;
      last_price := r.unit_cost;

    elsif r.kind = 'count' then
      delta := r.qty - q;
      if delta is distinct from r.old_qty then
        update public.stock_adjustments set qty = delta where id = r.id;
      end if;
      if delta > 0 then
        -- surplus: only at the unit price entered by hand
        if r.unit_cost is null then
          raise exception 'Перерахунок % «%» тепер показує надлишок % %. Відкрийте цей перерахунок, натисніть «Змінити» і вкажіть вартість одиниці надлишку — потім повторіть дію',
            to_char(r.date, 'DD.MM.YYYY'), it.name,
            replace(trim_scale(delta)::text, '.', ','), unit_name
            using errcode = '23514';
        end if;
        val := round(delta * r.unit_cost, 2);
        insert into public.stock_layers
          (owner_id, item_id, adjustment_id, date, ord, seq, qty, value, remaining_qty, remaining_value)
        values (r.owner_id, p_item_id, r.id, r.date, r.ord, r.seq, delta, val, delta, val);
        if r.old_cost is distinct from val then
          update public.stock_adjustments set total_cost = val where id = r.id;
        end if;
        q := q + delta;
        v := v + val;
      elsif delta = 0 then
        if r.old_cost is distinct from 0 then
          update public.stock_adjustments set total_cost = 0 where id = r.id;
        end if;
      else
        is_out := true;
        out_qty := -delta;
      end if;

    else
      is_out := true;
      out_qty := r.qty;
    end if;

    if is_out then
      if out_qty > q then
        raise exception 'Не вистачає товару «%»: на % було б % %, а списується %',
          it.name, to_char(r.date, 'DD.MM.YYYY'),
          replace(trim_scale(q)::text, '.', ','), unit_name,
          replace(trim_scale(out_qty)::text, '.', ',')
          using errcode = '23514';
      end if;

      -- FIFO: the oldest batch first; all batches here are dated on or before the record
      need := out_qty;
      out_cost := 0;
      for l in
        select sl.id, sl.remaining_qty, sl.remaining_value from public.stock_layers sl
        where sl.item_id = p_item_id and sl.remaining_qty > 0
        order by sl.date, sl.ord, sl.seq
      loop
        take := least(need, l.remaining_qty);
        val := case when take = l.remaining_qty then l.remaining_value
                    else round(take * l.remaining_value / l.remaining_qty, 2) end;
        insert into public.stock_allocations
          (owner_id, item_id, layer_id, usage_id, sale_item_id, adjustment_id, qty, value)
        values (r.owner_id, p_item_id, l.id,
          case when r.kind = 'usage' then r.id end,
          case when r.kind = 'sale' then r.id end,
          case when r.kind in ('writeoff', 'count') then r.id end,
          take, val);
        update public.stock_layers
          set remaining_qty = remaining_qty - take, remaining_value = remaining_value - val
          where id = l.id;
        out_cost := out_cost + val;
        need := need - take;
        exit when need = 0;
      end loop;
      q := q - out_qty;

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
        -- write-off / shortage: FIFO, or quantity × the price entered by hand
        -- a price entered for a SURPLUS of a count never prices its shortage: that is always FIFO
        m := case when r.unit_cost is null or r.surplus_only then out_cost
                  else round(out_qty * r.unit_cost, 2) end;
        if r.old_cost is distinct from m then
          update public.stock_adjustments set total_cost = m where id = r.id;
        end if;
        -- a hand-entered price: the difference from FIFO goes to the remaining batches (counted once)
        d := m - out_cost;
        if d <> 0 then
          select coalesce(sum(remaining_value), 0), coalesce(sum(remaining_qty), 0)
            into w_sum, q_sum
            from public.stock_layers where item_id = p_item_id and remaining_qty > 0;
          if q_sum = 0 then
            raise exception 'Списується весь залишок «%» (%): сума має дорівнювати вартості на складі — % грн. Залиште ціну за FIFO',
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
                              x.date, x.ord, x.seq) as rn
            from (
              select sl.id, sl.date, sl.ord, sl.seq,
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


-- ---------------------------------------------------------------------------
-- save_stock_adjustment: the same; it marks what the count's price is for
-- ---------------------------------------------------------------------------

create or replace function public.save_stock_adjustment(
  p_item_id uuid, p_date date, p_reason text, p_qty numeric, p_unit_cost numeric, p_comment text,
  p_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  it public.items;
  rec public.stock_adjustments;
  delta numeric(14, 3);
  new_id uuid;
  book numeric(14, 3);
  keep_price numeric(14, 4);
  surplus_only boolean;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('writeoff', 'count') then
    raise exception 'Виберіть причину' using errcode = '23514';
  end if;
  if p_qty is null or p_qty < 0 or (p_reason = 'writeoff' and p_qty = 0) then
    raise exception '%', case when p_reason = 'count'
      then 'Вкажіть фактичну кількість (0 або більше)' else 'Кількість має бути більшою за 0' end
      using errcode = '23514';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Кількість — не більше 3 знаків після коми' using errcode = '23514';
  end if;
  if p_unit_cost is not null and p_unit_cost < 0 then
    raise exception 'Вкажіть вартість одиниці (0 або більше)' using errcode = '23514';
  end if;
  if p_unit_cost is not null and p_unit_cost <> round(p_unit_cost, 4) then
    raise exception 'Вартість одиниці — не більше 4 знаків після коми' using errcode = '23514';
  end if;

  -- ============ change ============
  if p_id is not null then
    select * into rec from public.stock_adjustments where id = p_id and owner_id = uid for update;
    if not found then
      raise exception 'Коригування не знайдено' using errcode = '23503';
    end if;
    if rec.cancelled_at is not null then
      raise exception 'Скасований запис змінити не можна' using errcode = '42501';
    end if;
    if p_item_id is distinct from rec.item_id or p_date is distinct from rec.date
       or (p_reason = 'count') <> (rec.reason = 'count') then
      raise exception 'Товар, дату й дію коригування не змінюють — скасуйте його й запишіть нове'
        using errcode = '23514';
    end if;
    if rec.reason = 'count' then
      -- what CRM had at the count (without it) and the new difference
      book := rec.counted_qty - rec.qty;
      delta := p_qty - book;
      keep_price := p_unit_cost;
      -- the price is for a surplus only when it is a surplus now
      surplus_only := p_unit_cost is not null and delta > 0;
      -- a surplus price kept for later: the form sends no price for a shortage priced by FIFO
      if p_unit_cost is null and rec.price_for_surplus_only and delta <= 0 then
        keep_price := rec.unit_cost;
        surplus_only := true;
      end if;
      update public.stock_adjustments
        set counted_qty = p_qty, unit_cost = keep_price, price_for_surplus_only = surplus_only,
            comment = coalesce(btrim(p_comment), '')
        where id = p_id;
    else
      update public.stock_adjustments
        set qty = -p_qty, unit_cost = p_unit_cost, price_for_surplus_only = false,
            comment = coalesce(btrim(p_comment), '')
        where id = p_id;
    end if;
    perform public.recost_item(rec.item_id);
    return p_id;
  end if;

  -- ============ new ============
  -- a count is made only today (Kyiv): it is the stock at the moment of saving
  if p_reason = 'count' and p_date is distinct from public.kyiv_today() then
    raise exception 'Перерахунок можна зробити лише сьогоднішньою датою (%)',
      to_char(public.kyiv_today(), 'DD.MM.YYYY') using errcode = '23514';
  end if;
  perform public.check_business_date(p_date);
  perform public.stock_check_item(p_item_id, true);
  select * into it from public.items where id = p_item_id for update;

  -- one count of an item per day (the item row is locked: no race)
  if p_reason = 'count' and exists (
    select 1 from public.stock_adjustments a
    where a.item_id = p_item_id and a.reason = 'count' and a.cancelled_at is null and a.date = p_date
  ) then
    raise exception 'Сьогодні для «%» уже зроблено перерахунок. Щоб виправити кількість — відкрийте його в історії й натисніть «Змінити»',
      it.name using errcode = '23514';
  end if;

  if p_reason = 'count' then
    -- today, after every record entered so far: the stock at this moment is the current one
    -- (a count is only today and no record can be dated in the future)
    delta := p_qty - it.stock_qty;
    if delta = 0 then
      raise exception 'Фактична кількість збігається із залишком у CRM — коригувати нічого'
        using errcode = '23514';
    end if;
    if delta > 0 and p_unit_cost is null then
      raise exception 'Вкажіть вартість одиниці надлишку' using errcode = '23514';
    end if;
  else
    delta := -p_qty;
  end if;

  insert into public.stock_adjustments
    (owner_id, date, item_id, reason, qty, counted_qty, unit_cost, price_for_surplus_only, comment)
  values (
    uid, p_date, p_item_id, p_reason, delta,
    case when p_reason = 'count' then p_qty end,
    -- a count saved as a surplus: its price is for the surplus only
    p_unit_cost, p_reason = 'count' and delta > 0 and p_unit_cost is not null,
    coalesce(btrim(p_comment), '')
  )
  returning id into new_id;
  perform public.recost_item(p_item_id);
  return new_id;
end;
$$;

revoke all on function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text, uuid)
  from public, anon;
grant execute on function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text, uuid)
  to authenticated;


-- ---------------------------------------------------------------------------
-- v_stock_history: price_manual is false for a surplus price of a count that is a shortage now
-- ---------------------------------------------------------------------------

create or replace view public.v_stock_history
with (security_invoker = true)
as
select
  p.id, p.owner_id, 'purchase'::text as kind, p.date, p.seq, p.item_id,
  i.name as item_name, un.name as unit_name,
  p.qty, p.unit_cost, p.total as amount,
  null::uuid as object_id, null::text as object_address,
  p.comment, p.cancelled_at, p.cancel_reason, p.created_at,
  (
    exists (
      select 1 from public.usages u
      where u.item_id = p.item_id and u.cancelled_at is null and u.date >= p.date
    )
    or exists (
      select 1 from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p.item_id and si.cancelled_at is null and s.cancelled_at is null
        and s.date >= p.date
    )
  ) as used_after,
  null::uuid as sale_id,
  null::text as buyer,
  null::text as reason,
  true as is_inflow,
  null::numeric(14, 3) as counted_qty,
  null::boolean as price_manual
from public.purchases p
join public.items i on i.id = p.item_id
join public.units un on un.id = i.unit_id
union all
select
  u.id, u.owner_id, 'usage', u.date, u.seq, u.item_id,
  i.name, un.name,
  u.qty, case when u.qty > 0 then round(u.total_cost / u.qty, 4) end, u.total_cost,
  u.object_id, o.address,
  u.comment, u.cancelled_at, u.cancel_reason, u.created_at,
  false,
  null::uuid,
  null::text,
  null::text,
  false,
  null::numeric(14, 3),
  null::boolean
from public.usages u
join public.items i on i.id = u.item_id
join public.units un on un.id = i.unit_id
join public.objects o on o.id = u.object_id
union all
select
  si.id, si.owner_id, 'sale', s.date, si.seq, si.item_id,
  i.name, un.name,
  si.qty, case when si.qty > 0 then round(si.cost / si.qty, 4) end, si.cost,
  null::uuid, null::text,
  s.comment, coalesce(si.cancelled_at, s.cancelled_at),
  case when si.cancelled_at is not null then si.cancel_reason else s.cancel_reason end,
  si.created_at,
  false,
  s.id,
  coalesce(c.name, nullif(s.buyer_name, '')),
  null::text,
  false,
  null::numeric(14, 3),
  null::boolean
from public.sale_items si
join public.sales s on s.id = si.sale_id
join public.items i on i.id = si.item_id
join public.units un on un.id = i.unit_id
left join public.clients c on c.id = s.client_id
union all
select
  a.id, a.owner_id, 'adjustment', a.date, a.seq, a.item_id,
  i.name, un.name,
  abs(a.qty)::numeric(14, 3),
  case when a.qty <> 0 then round(a.total_cost / abs(a.qty), 4) end,
  a.total_cost,
  null::uuid, null::text,
  a.comment, a.cancelled_at, a.cancel_reason, a.created_at,
  false,
  null::uuid,
  null::text,
  a.reason,
  a.qty > 0,
  a.counted_qty,
  -- a surplus price of a count that is a shortage now does not price it: the shortage is by FIFO
  a.unit_cost is not null and not (a.price_for_surplus_only and a.qty <= 0)
from public.stock_adjustments a
join public.items i on i.id = a.item_id
join public.units un on un.id = i.unit_id;


-- ---------------------------------------------------------------------------
-- Rebuild every item with a flagged count and check the balance to the kopeck
-- ---------------------------------------------------------------------------

do $$
declare
  i record;
  bad record;
begin
  for i in
    select distinct a.item_id as id from public.stock_adjustments a
    where a.price_for_surplus_only
    order by 1
  loop
    perform public.recost_item(i.id);
  end loop;

  select it.name into bad
    from public.items it
    where coalesce((select sum(round(p.qty * p.unit_cost, 2)) from public.purchases p
                    where p.item_id = it.id and p.cancelled_at is null), 0)
        + coalesce((select sum(a.total_cost) from public.stock_adjustments a
                    where a.item_id = it.id and a.cancelled_at is null and a.qty > 0), 0)
      <> coalesce((select sum(u.total_cost) from public.usages u
                   where u.item_id = it.id and u.cancelled_at is null), 0)
        + coalesce((select sum(si.cost) from public.sale_items si join public.sales s on s.id = si.sale_id
                    where si.item_id = it.id and si.cancelled_at is null and s.cancelled_at is null), 0)
        + coalesce((select sum(a.total_cost) from public.stock_adjustments a
                    where a.item_id = it.id and a.cancelled_at is null and a.qty < 0), 0)
        + it.stock_value
    limit 1;
  if found then
    raise exception 'Surplus price transition: balance of «%» does not match', bad.name;
  end if;
end $$;
