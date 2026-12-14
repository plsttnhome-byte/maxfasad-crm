-- One price model for every object (owner decision 15.12.2026), replacing «work + materials on top»
-- (20261214180000 / 20261214190000-era objects.materials_billed):
--
--   objects.price            — the TOTAL agreed with the client for the whole object (work + materials).
--                              Adding materials never changes it; only the owner does (form / correction).
--   materials at cost        — Σ usages.total_cost (FIFO, unchanged) — real spending;
--   client price of a record — «Відсоток» (cost + round(cost × % / 100, 2)) or «Ціна для клієнта» per unit
--                              (round(qty × price, 2)); a record without either (old records) = its cost;
--   earnings on materials    — Σ (client price − cost): an informational PART of the profit, never added
--                              to it again; share of the work = total − materials for the client;
--   profit                   = total − materials at cost − other expenses (counted once);
--   left to pay              = total − payments.
-- This is exactly how objects worked before 20261214120000, so the 32 objects that were never billed
-- separately keep every number. Completion fixes final_price = the total and stores the earnings and the
-- breakdown for display; v_operations is unchanged (completion profit = final_profit, revenue = final_price).
--
-- Data transfer (test project only — every billed object was created there for checks): for each object
-- with materials_billed = true, price := its current «total for the client» from v_object_summary, so the
-- total, the profit and the left-to-pay of every object stay exactly the same; final_* are not touched.
-- The migration checks every value before and after and rolls back on any difference.
--
-- restore-safe-before: 20261214180000
-- (read by scripts/restore-lib.mjs) The data change touches only objects with materials_billed = true,
-- which did not exist before 20261214180000; backups of 20261214120000…20261215090000 are converted by
-- convertFormat() the same way.

-- ---------------------------------------------------------------------------
-- 1. Values before (all objects) and the transfer
-- ---------------------------------------------------------------------------

create temporary table price_model_before on commit drop as
  select v.id, o.materials_billed, o.price as old_price, v.total_price, v.paid, v.left_to_pay,
         v.expected_profit, v.materials_total, o.final_price, o.final_profit, o.updated_at
  from public.v_object_summary v join public.objects o on o.id = v.id;

alter table public.objects disable trigger user;
update public.objects o set price = b.total_price
  from price_model_before b
  where b.id = o.id and b.materials_billed and o.price is not null;
alter table public.objects enable trigger user;

-- ---------------------------------------------------------------------------
-- 2. The view (depends on materials_billed) is recreated at the end
-- ---------------------------------------------------------------------------

drop view public.v_object_summary;

drop function public.switch_object_to_markup(uuid, numeric, jsonb);

alter table public.objects
  drop constraint objects_final_markup_amount,
  drop column materials_billed,
  add constraint objects_final_markup_amount check (final_markup_amount is null or completed_at is not null);

drop function public.new_object_materials_billed();

-- ---------------------------------------------------------------------------
-- 3. trg_object_guard: copy of 20261215090000 without materials_billed
-- ---------------------------------------------------------------------------

create or replace function public.trg_object_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  st record;
begin
  if tg_op = 'UPDATE' and old.completed_at is not null then
    -- price: only correct_completed_price() (it sets app.price_correction for its own transaction)
    if (new.price is distinct from old.price
        and coalesce(current_setting('app.price_correction', true), '') <> 'on')
       or new.status_id is distinct from old.status_id
       or new.completed_at is distinct from old.completed_at
       or new.final_price is distinct from old.final_price
       or new.final_materials_cost is distinct from old.final_materials_cost
       or new.final_expenses_cost is distinct from old.final_expenses_cost
       or new.final_profit is distinct from old.final_profit
       or new.final_markup_amount is distinct from old.final_markup_amount
       or new.final_materials is distinct from old.final_materials then
      raise exception 'Об''єкт завершено: сума, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
    if new.estimate_approved_at is distinct from old.estimate_approved_at
       or new.estimate_changed_at is distinct from old.estimate_changed_at then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
  end if;

  -- archive of a not completed object: only without active payments, expenses and materials
  if tg_op = 'UPDATE' and old.archived_at is null and new.archived_at is not null
     and new.completed_at is null
     and (exists (select 1 from public.client_payments p
                   where p.object_id = new.id and p.cancelled_at is null)
          or exists (select 1 from public.expenses e
                      where e.object_id = new.id and e.cancelled_at is null)
          or exists (select 1 from public.usages u
                      where u.object_id = new.id and u.cancelled_at is null)) then
    raise exception 'Об''єкт не завершено, а в ньому вже є оплати, витрати чи матеріали. Щоб вони потрапили в прибуток, завершіть об''єкт з фактичною ціною (можна 0) або скасуйте помилкові записи. Потім його можна перенести в архів'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.estimate_approved_at is distinct from old.estimate_approved_at then
    if old.archived_at is not null and new.archived_at is not null then
      raise exception 'Об''єкт в архіві: кошторис лише для перегляду' using errcode = '42501';
    end if;
    if new.estimate_approved_at is not null then
      perform 1 from public.estimate_lines l where l.object_id = new.id and l.section = 'client';
      if not found then
        raise exception 'У кошторисі для клієнта немає рядків' using errcode = '23514';
      end if;
      new.estimate_approved_at := clock_timestamp();
    end if;
  end if;

  -- client is optional; when set — own, not archived
  if new.client_id is not null and (tg_op = 'INSERT' or new.client_id is distinct from old.client_id) then
    perform 1 from public.clients c
      where c.id = new.client_id and c.owner_id = new.owner_id and c.archived_at is null;
    if not found then
      raise exception 'Клієнта не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;

  if new.status_id is null then
    select s.id into new.status_id from public.object_statuses s
      where s.owner_id = new.owner_id and not s.is_hidden and not s.is_completed
      order by s.sort, s.name limit 1;
  end if;

  if tg_op = 'INSERT' or new.status_id is distinct from old.status_id then
    select s.* into st from public.object_statuses s
      where s.id = new.status_id and s.owner_id = new.owner_id;
    if not found or st.is_hidden then
      raise exception 'Статус не знайдено або його сховано' using errcode = '23503';
    end if;
    if st.is_completed and (new.completed_at is null or (tg_op = 'UPDATE' and old.completed_at is not null)) then
      raise exception 'Статус «завершено» ставиться лише кнопкою «Завершити об''єкт»'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.trg_object_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. save_usage: the record's way on any object; a new record without a way gets the default percent;
--    a changed record keeps its own way (an old record without one stays without one).
-- ---------------------------------------------------------------------------

create or replace function public.save_usage(
  p_id uuid, p_date date, p_object_id uuid, p_item_id uuid, p_qty numeric, p_comment text,
  p_markup_percent numeric default null, p_client_unit_price numeric default null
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
  v_percent numeric(6, 2);
  v_price numeric(14, 2);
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

  if p_markup_percent is not null and p_client_unit_price is not null then
    raise exception 'Вкажіть або відсоток, або ціну для клієнта' using errcode = '23514';
  end if;

  if p_client_unit_price is not null then
    perform public.check_client_unit_price(p_client_unit_price);
    v_price := p_client_unit_price;
  elsif p_markup_percent is not null then
    perform public.check_markup_percent(p_markup_percent);
    v_percent := p_markup_percent;
  elsif p_id is not null then
    v_percent := old_rec.markup_percent;
    v_price := old_rec.client_unit_price;
  else
    v_percent := public.default_markup_percent();
  end if;

  if p_id is null then
    insert into public.usages
      (owner_id, date, object_id, item_id, qty, comment, markup_percent, client_unit_price)
    values (uid, p_date, p_object_id, p_item_id, p_qty, coalesce(p_comment, ''), v_percent, v_price)
    returning id into new_id;
    perform public.recost_item(p_item_id);
    return new_id;
  end if;

  update public.usages set
    date = p_date, object_id = p_object_id, item_id = p_item_id, qty = p_qty,
    comment = coalesce(p_comment, ''), markup_percent = v_percent, client_unit_price = v_price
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

-- ---------------------------------------------------------------------------
-- 5. complete_object: final_price = the agreed total; earnings and breakdown kept for display
--    (p_percents stays accepted: percents / prices of records may still be set at completion)
-- ---------------------------------------------------------------------------

create or replace function public.complete_object(p_object_id uuid, p_percents jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  o public.objects;
  v_materials numeric(14, 2);
  v_expenses numeric(14, 2);
  v_markup numeric(14, 2);
  v_breakdown jsonb;
  v_status uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  -- lock the object: concurrent new expenses / usages wait and then see it completed
  select * into o from public.objects where id = p_object_id and owner_id = uid for update;
  if not found then
    raise exception 'Об''єкт не знайдено' using errcode = '23503';
  end if;
  if o.completed_at is not null then
    raise exception 'Об''єкт уже завершено' using errcode = '23514';
  end if;
  if o.archived_at is not null then
    raise exception 'Об''єкт в архіві — поверніть його з архіву, щоб завершити' using errcode = '23514';
  end if;
  if o.price is null then
    raise exception 'Вкажіть загальну суму для клієнта, щоб завершити об''єкт' using errcode = '23514';
  end if;

  perform public.apply_markup_percents(o.id, p_percents);

  select coalesce(sum(u.total_cost), 0) into v_materials
    from public.usages u where u.object_id = o.id and u.cancelled_at is null;
  select coalesce(sum(e.amount), 0) into v_expenses
    from public.expenses e where e.object_id = o.id and e.cancelled_at is null;
  select s.id into v_status from public.object_statuses s
    where s.owner_id = uid and s.is_completed limit 1;
  if v_status is null then
    raise exception 'Немає системного статусу «Завершено»' using errcode = '23503';
  end if;

  -- earnings on materials and the breakdown — for display only (a part of the profit)
  select
    coalesce(sum(public.usage_client_amount(u.total_cost, u.qty, u.markup_percent, u.client_unit_price)
                 - coalesce(u.total_cost, 0)), 0),
    coalesce(jsonb_agg(jsonb_build_object(
        'usage_id', u.id,
        'item_id', u.item_id,
        'qty', u.qty,
        'cost', coalesce(u.total_cost, 0),
        'percent', u.markup_percent,
        'unit_price', u.client_unit_price,
        'client', public.usage_client_amount(u.total_cost, u.qty, u.markup_percent, u.client_unit_price))
      order by u.date, u.seq), '[]'::jsonb)
    into v_markup, v_breakdown
    from public.usages u where u.object_id = o.id and u.cancelled_at is null;

  update public.objects set
    completed_at = clock_timestamp(),  -- real moment (stage 6)
    final_price = o.price,             -- the agreed total; materials never add to it
    final_materials_cost = v_materials,
    final_expenses_cost = v_expenses,
    final_markup_amount = v_markup,
    final_materials = v_breakdown,
    final_profit = o.price - v_materials - v_expenses,
    status_id = v_status
  where id = o.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. v_object_summary: total = price; earnings on materials for display. The client price of a record is
--    written inline (same rule as usage_client_amount), so the view needs no function privileges.
-- ---------------------------------------------------------------------------

create view public.v_object_summary
with (security_invoker = true)
as
select
  o.id,
  o.owner_id,
  o.client_id,
  c.name as client_name,
  c.phone as client_phone,
  o.address,
  o.name,
  o.price,
  o.status_id,
  s.name as status_name,
  s.is_completed as status_is_completed,
  o.start_date,
  o.archived_at,
  o.completed_at,
  coalesce(p.paid, 0)::numeric(14, 2) as paid,
  case when o.price is null then null else (o.price - coalesce(p.paid, 0))::numeric(14, 2) end as left_to_pay,
  coalesce(p.payments_count, 0) as payments_count,
  o.created_at,
  coalesce(e.expenses_total, 0)::numeric(14, 2) as expenses_total,
  (coalesce(m.materials_total, 0) + coalesce(e.expenses_total, 0))::numeric(14, 2) as cost_total,
  case when o.price is null then null
       else (o.price - coalesce(m.materials_total, 0) - coalesce(e.expenses_total, 0))::numeric(14, 2)
  end as expected_profit,
  coalesce(m.materials_total, 0)::numeric(14, 2) as materials_total,
  -- earnings on materials (Σ client price − cost); completed: as fixed at completion (old ones: none)
  case when o.completed_at is not null then o.final_markup_amount
       else coalesce(m.markup_total, 0) end::numeric(14, 2) as markup_amount,
  -- materials for the client (Σ client price) — a part of the total, never added to it
  case when o.completed_at is not null then o.final_materials_cost + o.final_markup_amount
       else coalesce(m.materials_total, 0) + coalesce(m.markup_total, 0) end::numeric(14, 2) as materials_price,
  o.price::numeric(14, 2) as total_price
from public.objects o
left join public.clients c on c.id = o.client_id
left join public.object_statuses s on s.id = o.status_id
left join lateral (
  select sum(cp.amount) as paid, count(*)::int as payments_count
  from public.client_payments cp
  where cp.object_id = o.id and cp.cancelled_at is null
) p on true
left join lateral (
  select sum(ex.amount) as expenses_total
  from public.expenses ex
  where ex.object_id = o.id and ex.cancelled_at is null
) e on true
left join lateral (
  select sum(us.total_cost) as materials_total,
         sum(case
               when us.client_unit_price is not null
                 then round(us.qty * us.client_unit_price, 2) - coalesce(us.total_cost, 0)
               when us.markup_percent is not null
                 then round(coalesce(us.total_cost, 0) * us.markup_percent / 100, 2)
               else 0
             end) as markup_total
  from public.usages us
  where us.object_id = o.id and us.cancelled_at is null
) m on true;

revoke all on public.v_object_summary from anon, authenticated;
grant select on public.v_object_summary to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Check: every object keeps its total, paid, left to pay, profit and final result; only the billed
--    objects got a new price, equal to their former total. Any difference → the migration rolls back.
-- ---------------------------------------------------------------------------

do $$
declare n int; moved int;
begin
  select count(*) into n
    from price_model_before b join public.v_object_summary v on v.id = b.id join public.objects o on o.id = b.id
   where v.total_price is distinct from b.total_price
      or v.paid is distinct from b.paid
      or v.left_to_pay is distinct from b.left_to_pay
      or v.expected_profit is distinct from b.expected_profit
      or v.materials_total is distinct from b.materials_total
      or o.final_price is distinct from b.final_price
      or o.final_profit is distinct from b.final_profit
      or (not b.materials_billed and (o.price is distinct from b.old_price or o.updated_at is distinct from b.updated_at));
  if n > 0 then
    raise exception 'Перенесення сум: % об''єктів змінили суми — міграцію скасовано', n;
  end if;
  select count(*) into moved from price_model_before where materials_billed;
  raise notice 'object_total_price: % objects moved to the total, all sums unchanged', moved;
end $$;
