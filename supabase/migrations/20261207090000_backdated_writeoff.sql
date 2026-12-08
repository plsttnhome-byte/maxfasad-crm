-- Write-off with an earlier date (agreed with the owner on 06.12.2026).
--
-- «Списати зі складу» may now be dated before the item's later operations, also before an already
-- saved count. This is how Max explains a shortage he finds out about later (the material spoiled
-- or was lost before the count): the write-off goes into the history on its own date, the count
-- absorbs it (its shortage gets smaller), the stock after the count stays as counted, and the
-- write-off is a loss of its month. Nothing is written off twice.
--
-- What does NOT change: recost_item (FIFO, the order of records, the check that the stock is never
-- negative at any point of the history — a write-off that does not fit is refused with the date),
-- counts (only today, one per item per day), hand prices, history, money and profit rules.
-- The only difference in save_stock_adjustment: no «not earlier than the last operation» rule.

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
