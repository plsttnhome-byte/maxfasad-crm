-- FIFO with fixed allocations (replaces the weighted average).
--
-- Stock is kept as batches (stock_layers): one per purchase and per surplus adjustment.
-- Every outflow (usage, sale line, damaged / lost / shortage) is allocated to batches strictly by
-- business date (date → receipts first → seq), oldest batch first; an outflow never takes a batch
-- dated after it. The allocations are stored (stock_allocations); a record's cost is their sum.
--
-- recost_item keeps its name and contract: every stock function already calls it after a write.
-- It rebuilds the item's batches and allocations from the active records in date order, so a
-- back-dated record moves later outflows to the batches they really had; every cost that changes
-- is written to the record and logged by trg_history_log as source 'recost' — completed objects get
-- their existing «Виправлення після завершення» from those rows; final_* are never touched.
--
-- Sums entered by hand stay as they are:
--   * damaged / lost / shortage: total_cost (M) is fixed once set. The quantity is still taken by
--     FIFO (X); the difference D = M − X is moved onto the remaining batches of the item
--     (stock_revaluations), proportionally to their value (kopecks by the largest remainder).
--     The remaining value never becomes negative; with no stock left D must be 0.
--   * surplus: its total_cost (or qty × fallback_unit_cost) is the batch value — never an average.
--
-- Balance per item, to the kopeck (checked by the migration below):
--   Σ purchases + Σ surpluses = Σ usages + Σ sale lines + Σ damaged + Σ lost + Σ shortages + stock value

-- ---------------------------------------------------------------------------
-- Tables (internal: read-only for the owner, written only by recost_item)
-- ---------------------------------------------------------------------------

create table public.stock_layers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id),
  item_id uuid not null references public.items (id),
  purchase_id uuid unique references public.purchases (id),
  adjustment_id uuid unique references public.stock_adjustments (id),
  date date not null,
  seq bigint not null,
  qty numeric(14, 3) not null check (qty > 0),
  value numeric(14, 2) not null check (value >= 0),
  remaining_qty numeric(14, 3) not null check (remaining_qty >= 0),
  remaining_value numeric(14, 2) not null check (remaining_value >= 0),
  check ((purchase_id is null) <> (adjustment_id is null))
);
create index stock_layers_item_idx on public.stock_layers (item_id, date, seq);

create table public.stock_allocations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id),
  item_id uuid not null references public.items (id),
  layer_id uuid not null references public.stock_layers (id) on delete cascade,
  usage_id uuid references public.usages (id),
  sale_item_id uuid references public.sale_items (id),
  adjustment_id uuid references public.stock_adjustments (id),
  qty numeric(14, 3) not null check (qty > 0),
  value numeric(14, 2) not null check (value >= 0),
  check (num_nonnulls(usage_id, sale_item_id, adjustment_id) = 1)
);
create index stock_allocations_item_idx on public.stock_allocations (item_id);
create index stock_allocations_usage_idx on public.stock_allocations (usage_id) where usage_id is not null;
create index stock_allocations_sale_item_idx on public.stock_allocations (sale_item_id) where sale_item_id is not null;
create index stock_allocations_adjustment_idx on public.stock_allocations (adjustment_id) where adjustment_id is not null;

create table public.stock_revaluations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id),
  item_id uuid not null references public.items (id),
  adjustment_id uuid not null references public.stock_adjustments (id),
  layer_id uuid not null references public.stock_layers (id) on delete cascade,
  amount numeric(14, 2) not null  -- change of the batch's remaining value (negative = decrease)
);
create index stock_revaluations_item_idx on public.stock_revaluations (item_id);

alter table public.stock_layers enable row level security;
alter table public.stock_allocations enable row level security;
alter table public.stock_revaluations enable row level security;
create policy "owner select" on public.stock_layers for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner select" on public.stock_allocations for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner select" on public.stock_revaluations for select to authenticated
  using (owner_id = (select auth.uid()));
revoke all on public.stock_layers, public.stock_allocations, public.stock_revaluations
  from anon, authenticated;
grant select on public.stock_layers, public.stock_allocations, public.stock_revaluations
  to authenticated;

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

-- ---------------------------------------------------------------------------
-- Adjustments: the unit value is always entered by hand (damaged / lost / shortage / surplus).
-- total_cost = |difference| × entered unit value; never an average or a purchase price.
-- Everything else as before (date not before the item's last operation, count → difference).
-- ---------------------------------------------------------------------------

create or replace function public.save_stock_adjustment(
  p_item_id uuid, p_date date, p_reason text, p_qty numeric, p_unit_cost numeric, p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  it public.items;
  last_date date;
  delta numeric(14, 3);
  new_id uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('damaged', 'lost', 'count') then
    raise exception 'Виберіть причину' using errcode = '23514';
  end if;
  perform public.check_business_date(p_date);
  perform public.stock_check_item(p_item_id, true);
  select * into it from public.items where id = p_item_id for update;

  -- not earlier than the item's last operation
  select max(d) into last_date from (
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
    if p_qty is null or p_qty < 0 then
      raise exception 'Вкажіть фактичну кількість (0 або більше)' using errcode = '23514';
    end if;
    if p_qty <> round(p_qty, 3) then
      raise exception 'Кількість — не більше 3 знаків після коми' using errcode = '23514';
    end if;
    -- the date is not before the last operation, so the stock at that date is the current stock
    delta := p_qty - it.stock_qty;
    if delta = 0 then
      raise exception 'Фактична кількість збігається із залишком у CRM — коригувати нічого'
        using errcode = '23514';
    end if;
  else
    perform public.stock_check_qty(p_qty);
    delta := -p_qty;
  end if;

  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception 'Вкажіть вартість одиниці (0 або більше)' using errcode = '23514';
  end if;
  if p_unit_cost <> round(p_unit_cost, 4) then
    raise exception 'Вартість одиниці — не більше 4 знаків після коми' using errcode = '23514';
  end if;

  insert into public.stock_adjustments
    (owner_id, date, item_id, reason, qty, counted_qty, fallback_unit_cost, total_cost, comment)
  values (
    uid, p_date, p_item_id, p_reason, delta,
    case when p_reason = 'count' then p_qty end,
    p_unit_cost, round(abs(delta) * p_unit_cost, 2), coalesce(btrim(p_comment), '')
  )
  returning id into new_id;
  perform public.recost_item(p_item_id);
  return new_id;
end;
$$;

revoke all on function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text) from public, anon;
grant execute on function public.save_stock_adjustment(uuid, date, text, numeric, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Preview before saving: which OTHER records change their cost.
-- preview_stock_change runs the very same stock function inside a savepoint, compares the costs
-- of all the owner's active stock records before and after, and rolls the savepoint back.
-- Nothing is saved. A failing function returns {error}; the real call then shows the message.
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
    select u.id, 'usage' as kind, u.total_cost as cost, u.date, i.name as item,
      o.address as target, o.completed_at is not null as completed, null::uuid as sale_id
    from public.usages u
    join public.items i on i.id = u.item_id
    join public.objects o on o.id = u.object_id
    where u.cancelled_at is null
    union all
    select si.id, 'sale', si.cost, s.date, i.name,
      coalesce(c.name, nullif(btrim(s.buyer_name), ''), 'Продаж'), false, s.id
    from public.sale_items si
    join public.sales s on s.id = si.sale_id
    join public.items i on i.id = si.item_id
    left join public.clients c on c.id = s.client_id
    where si.cancelled_at is null and s.cancelled_at is null
    union all
    select a.id, 'adjustment', a.total_cost, a.date, i.name,
      case a.reason when 'damaged' then 'Пошкоджено' when 'lost' then 'Втрачено'
        else case when a.qty > 0 then 'Перерахунок · надлишок' else 'Перерахунок · нестача' end end,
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
        'old', (b.value ->> 'cost')::numeric, 'new', (a.value ->> 'cost')::numeric)
      order by b.value ->> 'date', b.value ->> 'target', b.key)
    from jsonb_each(before) b
    join jsonb_each(after) a on a.key = b.key
    where (a.value -> 'cost') is distinct from (b.value -> 'cost')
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
-- v_operations: the same view; only the profit of a count adjustment changes — a shortage found by
-- a stock count lowers the stock value but is not a loss (agreed); damaged / lost stay a loss.
-- ---------------------------------------------------------------------------

create or replace view public.v_operations
with (security_invoker = true)
as
-- payments from clients (money in)
select
  'payment'::text as kind,
  p.id,
  p.date,
  p.created_at as happened_at,
  p.cancelled_at,
  p.cancel_reason,
  p.object_id,
  o.address as object_address,
  c.name as party_name,
  null::uuid as category_id,
  null::text as category_name,
  null::text as category_key,
  null::uuid as item_id,
  null::text as item_name,
  null::numeric(14, 3) as qty,
  ''::text as title,
  p.comment,
  p.amount as money_in,
  0::numeric(14, 2) as money_out,
  0::numeric(14, 2) as stock_in,
  0::numeric(14, 2) as stock_out_objects,
  0::numeric(14, 2) as stock_out_sales,
  0::numeric(14, 2) as profit,
  0::numeric(14, 2) as revenue,
  null::text as source_table,
  null::uuid as source_id,
  null::numeric(14, 2) as old_value,
  null::numeric(14, 2) as new_value,
  0::numeric(14, 2) as stock_adjust
from public.client_payments p
join public.objects o on o.id = p.object_id
left join public.clients c on c.id = o.client_id

union all
-- sales (money in; stock out at cost; profit = received − cost)
select
  'sale', s.id, s.date, s.created_at, s.cancelled_at, s.cancel_reason,
  null, null,
  coalesce(c.name, nullif(s.buyer_name, '')),  -- null = retail (the UI names it)
  null, null, null,
  null, si.items_text, null,
  '', s.comment,
  s.amount_received, 0, 0, 0,
  coalesce(si.cost, 0),
  s.amount_received - coalesce(si.cost, 0),
  s.amount_received,
  null, null, null, null,
  0
from public.sales s
left join public.clients c on c.id = s.client_id
left join lateral (
  select sum(x.cost) as cost,
         string_agg(i.name || ' × ' || trim(to_char(x.qty, 'FM999999999990.###')), '; ' order by x.seq)
           as items_text
  from public.sale_items x
  join public.items i on i.id = x.item_id
  where x.sale_id = s.id and x.cancelled_at is null
) si on true

union all
-- purchases (money out; stock in; never profit)
select
  'purchase', pu.id, pu.date, pu.created_at, pu.cancelled_at, pu.cancel_reason,
  null, null, null,
  null, null, null,
  pu.item_id, i.name, pu.qty,
  '', pu.comment,
  0, pu.total, pu.total, 0, 0,
  0, 0,
  null, null, null, null,
  0
from public.purchases pu
join public.items i on i.id = pu.item_id

union all
-- expenses (money out; profit only without object)
select
  'expense', e.id, e.date, e.created_at, e.cancelled_at, e.cancel_reason,
  e.object_id, o.address, null,
  e.category_id,
  coalesce(ec.name, e.category_name),
  coalesce(e.category_id::text, 'once:' || lower(regexp_replace(btrim(e.category_name), '\s+', ' ', 'g'))),
  null, null, null,
  e.title, e.comment,
  0, e.amount, 0, 0, 0,
  case when e.object_id is null then -e.amount else 0 end,
  0,
  null, null, null, null,
  0
from public.expenses e
left join public.objects o on o.id = e.object_id
left join public.expense_categories ec on ec.id = e.category_id

union all
-- usages (stock out to an object at cost; no money; profit only via completion / corrections)
select
  'usage', u.id, u.date, u.created_at, u.cancelled_at, u.cancel_reason,
  u.object_id, o.address, null,
  null, null, null,
  u.item_id, i.name, u.qty,
  '', u.comment,
  0, 0, 0, coalesce(u.total_cost, 0), 0,
  0, 0,
  null, null, null, null,
  0
from public.usages u
join public.objects o on o.id = u.object_id
join public.items i on i.id = u.item_id

union all
-- completion of an object (profit = final_profit, month of completion; revenue = final_price)
select
  'completion', o.id, (o.completed_at at time zone 'Europe/Kyiv')::date, o.completed_at, null, '',
  o.id, o.address, c.name,
  null, null, null,
  null, null, null,
  '', '',
  0, 0, 0, 0, 0,
  o.final_profit, o.final_price,
  null, null, null, null,
  0
from public.objects o
left join public.clients c on c.id = o.client_id
where o.completed_at is not null

union all
-- corrections of completed objects (stage 6): every change after completed_at of an expense amount or
-- a usage cost (recost rows included), and every cancellation; old − new, cancel: new = 0;
-- Kyiv date of the change. A history row where the field did not change is skipped, so a qty change
-- counts once — through its recost row.
select
  'correction', h.id, (h.changed_at at time zone 'Europe/Kyiv')::date, h.changed_at, null, '',
  o.id, o.address, null,
  e.category_id,
  coalesce(ec.name, e.category_name),
  null,
  u.item_id, i.name, null,
  h.source, '',  -- title of a correction = its source: user / recost
  0, 0, 0, 0, 0,
  coalesce((h.old_values ->> f.col)::numeric, 0)
    - case when h.action = 'cancel' then 0 else coalesce((h.new_values ->> f.col)::numeric, 0) end,
  0,
  h.table_name, h.record_id,
  (h.old_values ->> f.col)::numeric(14, 2),
  case when h.action = 'cancel' then null else (h.new_values ->> f.col)::numeric(14, 2) end,
  0
from public.operation_history h
cross join lateral (
  select case h.table_name when 'expenses' then 'amount' else 'total_cost' end as col
) f
join public.objects o on o.id = (h.old_values ->> 'object_id')::uuid
left join public.expenses e on h.table_name = 'expenses' and e.id = h.record_id
left join public.expense_categories ec on ec.id = e.category_id
left join public.usages u on h.table_name = 'usages' and u.id = h.record_id
left join public.items i on i.id = u.item_id
where h.table_name in ('expenses', 'usages')
  and o.completed_at is not null
  and h.changed_at > o.completed_at
  and (h.action = 'cancel' or (h.old_values -> f.col) is distinct from (h.new_values -> f.col))

union all
-- price corrections of completed objects: profit = new − old, Kyiv date of the change; revenue 0.
select
  'correction', h.id, (h.changed_at at time zone 'Europe/Kyiv')::date, h.changed_at, null, '',
  o.id, o.address, null,
  null, null, null,
  null, null, null,
  h.source, '',
  0, 0, 0, 0, 0,
  (h.new_values ->> 'price')::numeric - (h.old_values ->> 'price')::numeric,
  0,
  h.table_name, h.record_id,
  (h.old_values ->> 'price')::numeric(14, 2),
  (h.new_values ->> 'price')::numeric(14, 2),
  0
from public.operation_history h
join public.objects o on o.id = h.record_id
where h.table_name = 'objects'
  and o.completed_at is not null
  and h.changed_at > o.completed_at
  and (h.old_values -> 'price') is distinct from (h.new_values -> 'price')

union all
-- stock adjustments: no money; damaged / lost = loss of its month; count (shortage or surplus) — no profit;
-- title = reason (damaged / lost / count)
select
  'adjustment', a.id, a.date, a.created_at, a.cancelled_at, a.cancel_reason,
  null, null, null,
  null, null, null,
  a.item_id, i.name, a.qty,
  a.reason, a.comment,
  0, 0, 0, 0, 0,
  -- loss only for damaged / lost; a count shortage and a surplus change the stock value, not profit
  case when a.qty < 0 and a.reason <> 'count' then -coalesce(a.total_cost, 0) else 0 end,
  0,
  null, null, null, null,
  case when a.qty < 0 then -coalesce(a.total_cost, 0) else coalesce(a.total_cost, 0) end
from public.stock_adjustments a
join public.items i on i.id = a.item_id;


-- ---------------------------------------------------------------------------
-- Transition: rebuild every item by FIFO and check it
-- ---------------------------------------------------------------------------

do $$
declare
  i record;
  bad record;
begin
  create temp table fifo_before on commit drop as
    select id, stock_qty from public.items;

  for i in
    select it.id from public.items it
    where exists (select 1 from public.purchases p where p.item_id = it.id)
       or exists (select 1 from public.usages u where u.item_id = it.id)
       or exists (select 1 from public.sale_items si where si.item_id = it.id)
       or exists (select 1 from public.stock_adjustments a where a.item_id = it.id)
    order by it.id
  loop
    perform public.recost_item(i.id);
  end loop;

  -- the quantity on hand never changes in the transition
  select it.name, b.stock_qty as before, it.stock_qty as after into bad
    from public.items it join fifo_before b on b.id = it.id
    where it.stock_qty <> b.stock_qty limit 1;
  if found then
    raise exception 'FIFO transition: quantity of «%» changed % → %', bad.name, bad.before, bad.after;
  end if;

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
    raise exception 'FIFO transition: balance of «%» does not match', bad.name;
  end if;
end $$;
