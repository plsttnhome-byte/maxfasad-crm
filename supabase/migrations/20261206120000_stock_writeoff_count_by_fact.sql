-- Stock adjustments: two simple actions, FIFO price by default, a count keeps the counted quantity.
-- Agreed with the owner on 06.12.2026 (replaces the adjustment rules of 20261204175549 / 20261205140053;
-- those migrations are applied and not edited).
--
-- 1. «Списати зі складу» (reason 'writeoff'): one action instead of damaged / lost. A fixed quantity
--    leaves the stock; its value is a loss of its month («Списання складу»); no money; no object.
--    Old damaged / lost records stay as they are and work exactly like a write-off.
-- 2. «Перерахунок» (reason 'count'): only TODAY (Kyiv), one per item per day. It keeps the COUNTED
--    quantity at the moment it is saved, not a fixed difference. Records of earlier days are before it;
--    records of the same day are before it when they were entered before it (seq), after it otherwise.
--    recost_item finds the difference every time: counted − stock at that moment. A forgotten back-dated
--    purchase or usage changes the difference, never the stock after the count. Shortage → an outflow by
--    FIFO; surplus → a new batch at the unit price entered by hand; equal → nothing (qty 0). A count never
--    touches profit or money.
-- 3. Price of an outflow adjustment (write-off, count shortage): unit_cost null = automatic, by FIFO
--    (the record's value is exactly what its batches give, recomputed with every change). unit_cost set
--    = entered by hand: value = quantity × unit_cost; the difference from FIFO is moved onto the remaining
--    batches of the item (stock_revaluations, as before) — counted once, the balance stays exact.
--    Surplus always needs a hand-entered unit_cost; nothing is ever substituted automatically.
-- 4. Adjustments can be changed (quantity / counted quantity, price, comment) through
--    save_stock_adjustment(..., p_id); item, date and action stay. Cancel as before.
--
-- Order of one item's records (recost_item): date → part of the day (before / after each count of that
-- day, by seq) → receipts, outflows, the count → seq.
--
-- Balance per item, to the kopeck (checked below):
--   Σ purchases + Σ surpluses = Σ usages + Σ sale lines + Σ write-offs + Σ shortages + stock value

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

-- the column already holds the hand-entered unit value of every adjustment (20261205140053)
alter table public.stock_adjustments rename column fallback_unit_cost to unit_cost;
alter table public.stock_adjustments drop constraint stock_adjustments_fallback_unit_cost_check;
alter table public.stock_adjustments
  add constraint stock_adjustments_unit_cost_check check (unit_cost >= 0);
comment on column public.stock_adjustments.unit_cost is
  'Unit price entered by hand; null = automatic by FIFO (outflows only). Surplus always needs it.';

alter table public.stock_adjustments drop constraint stock_adjustments_reason_check;
alter table public.stock_adjustments add constraint stock_adjustments_reason_check
  check (reason in ('writeoff', 'count', 'damaged', 'lost'));   -- damaged / lost: old records only

-- a count may end with no difference (after a back-dated record); every other adjustment moves stock
alter table public.stock_adjustments drop constraint stock_adjustments_qty_check;
alter table public.stock_adjustments add constraint stock_adjustments_qty_check
  check (qty <> 0 or reason = 'count');
comment on column public.stock_adjustments.qty is
  'Signed difference: − write-off / shortage, + surplus. For a count it is derived by recost_item.';

-- the order of batches inside one day (as in recost_item): part of the day × 3 + receipts 0 /
-- outflows 1 / count 2 — a purchase entered after today's count is newer than the count's surplus
alter table public.stock_layers add column ord smallint not null default 0;
drop index public.stock_layers_item_idx;
create index stock_layers_item_idx on public.stock_layers (item_id, date, ord, seq);

-- ---------------------------------------------------------------------------
-- recost_item: FIFO engine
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
           p.unit_cost, null::numeric as old_cost, null::numeric as old_qty
      from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select 1, 'usage', u.id, u.owner_id, u.date, u.seq, u.qty, null, u.total_cost, null
      from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select 1, 'sale', si.id, si.owner_id, s.date, si.seq, si.qty, null, si.cost, null
      from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    union all
    -- write-off (old damaged / lost included): a fixed quantity
    select 1, 'writeoff', a.id, a.owner_id, a.date, a.seq, -a.qty, a.unit_cost, a.total_cost, a.qty
      from public.stock_adjustments a
      where a.item_id = p_item_id and a.cancelled_at is null and a.reason <> 'count'
    union all
    -- count: the counted quantity at the moment it was saved
    select 2, 'count', a.id, a.owner_id, a.date, a.seq, a.counted_qty, a.unit_cost, a.total_cost, a.qty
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
        m := case when r.unit_cost is null then out_cost else round(out_qty * r.unit_cost, 2) end;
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
-- save_stock_adjustment: new (p_id null) or a change of an existing one (p_id).
--   p_reason: 'writeoff' (p_qty = how much to write off) or 'count' (p_qty = counted quantity).
--   p_unit_cost: null = automatic by FIFO; a number = entered by hand (required for a surplus).
-- A new write-off is dated not before the item's last operation; a new count only today, one per item
-- per day. A change keeps item, date and action; it changes the quantity, the price and the comment.
-- ---------------------------------------------------------------------------

drop function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text);

create function public.save_stock_adjustment(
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
  last_date date;
  delta numeric(14, 3);
  new_id uuid;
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
      update public.stock_adjustments
        set counted_qty = p_qty, unit_cost = p_unit_cost, comment = coalesce(btrim(p_comment), '')
        where id = p_id;
    else
      update public.stock_adjustments
        set qty = -p_qty, unit_cost = p_unit_cost, comment = coalesce(btrim(p_comment), '')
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

  -- not earlier than the item's last operation
  select max(x.d) into last_date from (
    select p.date as d from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select u.date from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select s.date from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    union all
    select a.date from public.stock_adjustments a where a.item_id = p_item_id and a.cancelled_at is null
  ) x;
  if last_date is not null and p_date < last_date then
    raise exception 'Дата коригування — не раніше %, дати останньої операції товару',
      to_char(last_date, 'DD.MM.YYYY') using errcode = '23514';
  end if;

  if p_reason = 'count' then
    -- today, after every record entered so far: the stock at this moment is the current one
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
    (owner_id, date, item_id, reason, qty, counted_qty, unit_cost, comment)
  values (
    uid, p_date, p_item_id, p_reason, delta,
    case when p_reason = 'count' then p_qty end,
    p_unit_cost, coalesce(btrim(p_comment), '')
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
-- Preview: an adjustment is listed when its value OR its quantity changes (a count absorbs a
-- back-dated record: «нестача 3 → 8»). Same function otherwise.
-- ---------------------------------------------------------------------------

create or replace function public.stock_cost_snapshot()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(x.id, to_jsonb(x) - 'id'), '{}'::jsonb)
  from (
    select u.id, 'usage' as kind, u.total_cost as cost, null::numeric as qty, u.date, i.name as item,
      o.address as target, o.completed_at is not null as completed, null::uuid as sale_id
    from public.usages u
    join public.items i on i.id = u.item_id
    join public.objects o on o.id = u.object_id
    where u.cancelled_at is null
    union all
    select si.id, 'sale', si.cost, null, s.date, i.name,
      coalesce(c.name, nullif(btrim(s.buyer_name), ''), 'Продаж'), false, s.id
    from public.sale_items si
    join public.sales s on s.id = si.sale_id
    join public.items i on i.id = si.item_id
    left join public.clients c on c.id = s.client_id
    where si.cancelled_at is null and s.cancelled_at is null
    union all
    select a.id, 'adjustment', a.total_cost, a.qty, a.date, i.name,
      case when a.reason = 'count' then 'Перерахунок' else 'Списано зі складу' end,
      false, null
    from public.stock_adjustments a
    join public.items i on i.id = a.item_id
    where a.cancelled_at is null
  ) x
$$;

create or replace function public.preview_stock_change(p_fn text, p_args jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  call text;
  before jsonb;
  after jsonb;
  self_id text := p_args ->> 'p_id';
  failed text;
begin
  if p_fn is null or p_fn not in ('save_purchase', 'cancel_purchase', 'save_usage', 'cancel_usage',
      'save_sale', 'cancel_sale', 'save_stock_adjustment', 'cancel_stock_adjustment') then
    raise exception 'Невідома дія' using errcode = '22023';
  end if;
  if p_args is null or jsonb_typeof(p_args) <> 'object' then
    raise exception 'Невідомі параметри' using errcode = '22023';
  end if;
  select string_agg(format('%I => %s', e.key,
           case when jsonb_typeof(e.value) = 'null' then 'NULL' else quote_literal(e.value #>> '{}') end),
         ', ')
    into call
    from jsonb_each(p_args) e;

  before := public.stock_cost_snapshot();
  begin
    execute format('select public.%I(%s)', p_fn, coalesce(call, ''));
    after := public.stock_cost_snapshot();
    raise exception 'preview-rollback' using errcode = 'P0002';
  exception when others then
    if sqlstate <> 'P0002' or sqlerrm <> 'preview-rollback' then
      failed := sqlerrm;
    end if;
  end;
  if failed is not null then
    return jsonb_build_object('error', failed, 'changes', '[]'::jsonb);
  end if;

  -- other records only: not the record itself (and not the lines of the same sale)
  return jsonb_build_object('changes', coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', b.key, 'kind', b.value ->> 'kind', 'date', b.value ->> 'date',
        'item', b.value ->> 'item', 'target', b.value ->> 'target',
        'completed', (b.value ->> 'completed')::boolean,
        'old', (b.value ->> 'cost')::numeric, 'new', (a.value ->> 'cost')::numeric,
        'old_qty', (b.value ->> 'qty')::numeric, 'new_qty', (a.value ->> 'qty')::numeric)
      order by b.value ->> 'date', b.value ->> 'target', b.key)
    from jsonb_each(before) b
    join jsonb_each(after) a on a.key = b.key
    where ((a.value -> 'cost') is distinct from (b.value -> 'cost')
           or (a.value -> 'qty') is distinct from (b.value -> 'qty'))
      and (self_id is null
           or (b.key <> self_id and coalesce(b.value ->> 'sale_id', '') <> self_id))
  ), '[]'::jsonb));
end;
$$;

revoke all on function public.stock_cost_snapshot() from public, anon;
grant execute on function public.stock_cost_snapshot() to authenticated;
revoke all on function public.preview_stock_change(text, jsonb) from public, anon;
grant execute on function public.preview_stock_change(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- v_stock_history: the same columns; a count with no difference no longer divides by zero.
-- Appended: counted_qty (count) and price_manual (the adjustment price was entered by hand).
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
  a.unit_cost is not null
from public.stock_adjustments a
join public.items i on i.id = a.item_id
join public.units un on un.id = i.unit_id;

-- ---------------------------------------------------------------------------
-- Transition: old adjustments keep their entered value (their price stays «entered by hand»);
-- every item with an adjustment is rebuilt (counts now by the counted quantity) and checked.
-- ---------------------------------------------------------------------------

do $$
declare
  i record;
  bad record;
begin
  -- the source 'recost' fills a previously empty field without a history row
  perform set_config('app.change_source', 'recost', true);
  update public.stock_adjustments
    set unit_cost = round(total_cost / abs(qty), 4)
    where unit_cost is null and cancelled_at is null and qty <> 0 and total_cost is not null;
  perform set_config('app.change_source', '', true);

  for i in
    select it.id from public.items it
    where exists (select 1 from public.stock_adjustments a where a.item_id = it.id)
    order by it.id
  loop
    perform public.recost_item(i.id);
  end loop;

  -- balance to the kopeck for every item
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
    raise exception 'Adjustment transition: balance of «%» does not match', bad.name;
  end if;
end $$;
