-- Error texts only (agreed with the owner on 07.12.2026): the old word «коригування» → «списання»
-- in three messages Max can see. «Перерахунок» was removed (20261207150000); the only stock
-- adjustment left is «Списати зі складу». The functions below are exact copies of their latest
-- versions (save_stock_adjustment — 20261207150000; cancel_stock_adjustment and
-- trg_item_unit_guard — 20261204175549) with only these texts changed. No logic, data or
-- privileges change (create or replace keeps the existing grants).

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
  rec public.stock_adjustments;
  new_id uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  if p_reason is distinct from 'writeoff' then
    raise exception 'Виберіть причину' using errcode = '23514';
  end if;
  if p_qty is null or p_qty <= 0 then
    raise exception 'Кількість має бути більшою за 0' using errcode = '23514';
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
      raise exception 'Списання не знайдено' using errcode = '23503';
    end if;
    if rec.cancelled_at is not null then
      raise exception 'Скасований запис змінити не можна' using errcode = '42501';
    end if;
    if rec.reason = 'count' or p_item_id is distinct from rec.item_id or p_date is distinct from rec.date then
      raise exception 'У списанні не змінюють товар і дату — скасуйте його й запишіть нове'
        using errcode = '23514';
    end if;
    update public.stock_adjustments
      set qty = -p_qty, unit_cost = p_unit_cost, comment = coalesce(btrim(p_comment), '')
      where id = p_id;
    perform public.recost_item(rec.item_id);
    return p_id;
  end if;

  -- ============ new: any date (also earlier than other records); FIFO checks the stock ============
  perform public.check_business_date(p_date);
  perform public.stock_check_item(p_item_id, true);
  perform 1 from public.items where id = p_item_id for update;

  insert into public.stock_adjustments
    (owner_id, date, item_id, reason, qty, unit_cost, comment)
  values (uid, p_date, p_item_id, 'writeoff', -p_qty, p_unit_cost, coalesce(btrim(p_comment), ''))
  returning id into new_id;
  perform public.recost_item(p_item_id);
  return new_id;
end;
$$;

create or replace function public.cancel_stock_adjustment(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec public.stock_adjustments;
begin
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Вкажіть причину скасування' using errcode = '23514';
  end if;
  select * into rec from public.stock_adjustments where id = p_id and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Списання не знайдено' using errcode = '23503';
  end if;
  update public.stock_adjustments set cancelled_at = now(), cancel_reason = btrim(p_reason)
    where id = p_id;
  perform public.recost_item(rec.item_id);
end;
$$;

create or replace function public.trg_item_unit_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id then
    perform 1 from public.units u
      where u.id = new.unit_id and u.owner_id = new.owner_id and not u.is_hidden;
    if not found then
      raise exception 'Одиницю не знайдено або її сховано' using errcode = '23503';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.unit_id is distinct from old.unit_id then
    if exists (select 1 from public.purchases p where p.item_id = old.id)
       or exists (select 1 from public.usages u where u.item_id = old.id)
       or exists (select 1 from public.sale_items si where si.item_id = old.id)
       or exists (select 1 from public.stock_adjustments a where a.item_id = old.id) then
      raise exception 'Одиницю не можна змінити: товар уже має закупівлі, використання, продажі або списання'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
