-- Usages: one item may be recorded on one object several times as separate records
-- (agreed with the owner on 05.12.2026; docs/PLAN.md: «кожне використання — окремий запис»).
-- Was: «one item = one record» per object (unique index + a check in save_usage).
-- Sums already add up every active record (v_object_summary, v_object_plan_vs_fact, complete_object),
-- recost_item has no tie to the object, completed-object rules work per record. No data changes.

drop index public.usages_object_item_active_key;

-- save_usage: exactly as in stage 4, without the «already recorded on the object» check.
create or replace function public.save_usage(
  p_id uuid, p_date date, p_object_id uuid, p_item_id uuid, p_qty numeric, p_comment text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  old_rec public.usages;
  new_id uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  perform public.check_business_date(p_date);
  perform public.stock_check_qty(p_qty);

  if p_id is not null then
    select * into old_rec from public.usages where id = p_id and owner_id = uid for update;
    if not found then
      raise exception 'Запис використання не знайдено' using errcode = '23503';
    end if;
  end if;

  -- new or changed object: own, not archived, not completed
  if p_id is null or p_object_id is distinct from old_rec.object_id then
    perform 1 from public.objects o
      where o.id = p_object_id and o.owner_id = uid and o.archived_at is null and o.completed_at is null;
    if not found then
      raise exception 'Матеріали записуються лише на активний об''єкт' using errcode = '23503';
    end if;
  end if;
  perform public.stock_check_item(p_item_id, p_id is null or p_item_id is distinct from old_rec.item_id);

  if p_id is null then
    insert into public.usages (owner_id, date, object_id, item_id, qty, comment)
    values (uid, p_date, p_object_id, p_item_id, p_qty, coalesce(p_comment, ''))
    returning id into new_id;
    perform public.recost_item(p_item_id);
    return new_id;
  end if;

  update public.usages set
    date = p_date, object_id = p_object_id, item_id = p_item_id, qty = p_qty,
    comment = coalesce(p_comment, '')
  where id = p_id;

  if old_rec.item_id <> p_item_id then
    perform public.recost_item(least(old_rec.item_id, p_item_id));
    perform public.recost_item(greatest(old_rec.item_id, p_item_id));
  else
    perform public.recost_item(p_item_id);
  end if;
  return p_id;
end;
$$;

revoke all on function public.save_usage(uuid, date, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.save_usage(uuid, date, uuid, uuid, numeric, text) to authenticated;
