-- Markup per material record (owner decision 14.12.2026), replacing one markup per object
-- (20261214120000, applied only to the test project).
--
-- Model:
--   objects.price            — cost of the WORK only (unchanged);
--   objects.materials_billed — true: the client pays the materials separately (cost + markup per record);
--                              false: old calculation — the work price already includes the materials
--                              (every object created before 20261214120000; nothing about them changes);
--   usages.markup_percent    — markup of THIS record, 0…1000 %, 2 decimals; NULL on an old-calculation
--                              object. Every record has its own percent: the same item recorded twice has
--                              two percents; changing one record changes nothing else;
--   markup of a record       = round(usages.total_cost × markup_percent / 100, 2) — total_cost is the FIFO
--                              cost (recost_item, unchanged), so the markup follows the cost while the
--                              object is active;
--   materials for the client = Σ (cost + markup) of the active records;
--   total for the client     = price + materials for the client           (old calculation: = price);
--   profit                   = total − materials − expenses.
-- A new record gets app_settings.default_markup_percent (30) unless the form sends another percent;
-- a changed record keeps its percent unless a new one is sent (never overwritten by the default).
--
-- Completion (complete_object, optional p_percents {usage_id: percent} chosen in the dialog):
--   final_markup_amount = Σ markups of the records, fixed to the kopeck; final_price = the total.
--   After completion the percents are fixed (trg_completed_object_lock lets only qty / cost change) and
--   the total for the client does not change: a qty change after completion changes only the cost and
--   the profit (stage 6 corrections). v_operations is unchanged — the markup is counted once.
--
-- Old object → markup: only switch_object_to_markup(), with a new work price and a percent for every
-- active record, all entered by the owner. Back is not possible.
--
-- restore-safe-before: 20261214120000
-- (read by scripts/restore-lib.mjs) The data changes below only touch rows created under 20261214120000
-- (objects with markup_percent and their records). Rows of an older backup never had those values, so
-- after a restore they are exactly what this migration would leave (materials_billed = false,
-- markup_percent NULL). A backup made under 20261214120000 is converted by convertFormat().

-- ---------------------------------------------------------------------------
-- 1. The view depends on objects.markup_percent — recreated at the end
-- ---------------------------------------------------------------------------

drop view public.v_object_summary;

-- ---------------------------------------------------------------------------
-- 2. objects: materials_billed instead of one percent per object
-- ---------------------------------------------------------------------------

-- new object of a signed-in owner → true; existing rows and a restore run without a signed-in user → false
create function public.new_object_materials_billed()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select auth.uid() is not null
$$;
revoke all on function public.new_object_materials_billed() from public, anon;
grant execute on function public.new_object_materials_billed() to authenticated;

alter table public.objects
  add column materials_billed boolean not null default public.new_object_materials_billed();

-- conversion of the rows made under 20261214120000 (only test data)
alter table public.objects disable trigger user;
update public.objects set materials_billed = true where markup_percent is not null;
alter table public.objects enable trigger user;

-- ---------------------------------------------------------------------------
-- 3. usages: own percent per record
-- ---------------------------------------------------------------------------

alter table public.usages
  add column markup_percent numeric(6, 2) check (markup_percent between 0 and 1000);

-- every active record of an object that had one percent gets that percent (format conversion, no history:
-- the amounts stay the same — such objects have one record each in the test project; a completed one
-- keeps its fixed final_markup_amount anyway). Cancelled records stay as they are.
alter table public.usages disable trigger user;
update public.usages u set markup_percent = o.markup_percent
  from public.objects o
  where o.id = u.object_id and o.markup_percent is not null and u.cancelled_at is null;
alter table public.usages enable trigger user;

alter table public.objects
  drop constraint objects_final_markup_together,
  drop column markup_percent,
  drop column final_markup_percent,
  add constraint objects_final_markup_amount check (
    (final_markup_amount is null or completed_at is not null)
    and (completed_at is null or not materials_billed or final_markup_amount is not null)
  );

-- ---------------------------------------------------------------------------
-- 4. trg_object_guard: copy of 20261214120000 with materials_billed instead of the percent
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
       or new.materials_billed is distinct from old.materials_billed
       or new.final_markup_amount is distinct from old.final_markup_amount then
      raise exception 'Об''єкт завершено: вартість, націнка, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
    if new.estimate_approved_at is distinct from old.estimate_approved_at
       or new.estimate_changed_at is distinct from old.estimate_changed_at then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
  end if;

  -- old calculation → markup: only switch_object_to_markup(); never back
  if tg_op = 'UPDATE' and new.materials_billed is distinct from old.materials_billed
     and (old.materials_billed
          or coalesce(current_setting('app.markup_switch', true), '') <> 'on') then
    raise exception 'Перейти на націнку можна лише кнопкою «Перейти на націнку»; назад — не можна'
      using errcode = '42501';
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
-- 5. Percent check shared by the functions below
-- ---------------------------------------------------------------------------

create function public.check_markup_percent(p numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null or p < 0 or p > 1000 or p <> round(p, 2) then
    raise exception 'Націнка — від 0 до 1000 %%, до двох знаків після коми' using errcode = '23514';
  end if;
end;
$$;
revoke all on function public.check_markup_percent(numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. save_usage: 20261205114543 + the record's percent (p_markup_percent, optional)
--    billed object: new record — the sent percent or the default; changed record — the sent percent or
--    its own (moved from an old-calculation object: the default); old-calculation object: no percent.
-- ---------------------------------------------------------------------------

drop function public.save_usage(uuid, date, uuid, uuid, numeric, text);

create function public.save_usage(
  p_id uuid, p_date date, p_object_id uuid, p_item_id uuid, p_qty numeric, p_comment text,
  p_markup_percent numeric default null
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
  v_billed boolean;
  v_percent numeric(6, 2);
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

  select o.materials_billed into v_billed from public.objects o
    where o.id = p_object_id and o.owner_id = uid;
  if not coalesce(v_billed, false) then
    if p_markup_percent is not null then
      raise exception 'Об''єкт на старому розрахунку: вартість робіт уже включає матеріали, націнки немає'
        using errcode = '23514';
    end if;
    v_percent := null;
  else
    if p_markup_percent is not null then
      perform public.check_markup_percent(p_markup_percent);
      v_percent := p_markup_percent;
    elsif p_id is not null and old_rec.markup_percent is not null then
      v_percent := old_rec.markup_percent;
    else
      v_percent := public.default_markup_percent();
      if v_percent is null then
        raise exception 'Вкажіть націнку на матеріал' using errcode = '23514';
      end if;
    end if;
  end if;

  if p_id is null then
    insert into public.usages (owner_id, date, object_id, item_id, qty, comment, markup_percent)
    values (uid, p_date, p_object_id, p_item_id, p_qty, coalesce(p_comment, ''), v_percent)
    returning id into new_id;
    perform public.recost_item(p_item_id);
    return new_id;
  end if;

  update public.usages set
    date = p_date, object_id = p_object_id, item_id = p_item_id, qty = p_qty,
    comment = coalesce(p_comment, ''), markup_percent = v_percent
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

revoke all on function public.save_usage(uuid, date, uuid, uuid, numeric, text, numeric) from public, anon;
grant execute on function public.save_usage(uuid, date, uuid, uuid, numeric, text, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Percents of several records of one active billed object ({usage_id: percent}); used by the
--    completion and by the switch. Every key must be an active record of this object.
-- ---------------------------------------------------------------------------

create function public.apply_markup_percents(p_object_id uuid, p_percents jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  v numeric;
begin
  if p_percents is null then
    return;
  end if;
  if jsonb_typeof(p_percents) <> 'object' then
    raise exception 'Невідомі параметри' using errcode = '22023';
  end if;
  for e in select key, value from jsonb_each(p_percents) loop
    if jsonb_typeof(e.value) <> 'number' then
      raise exception 'Націнка — від 0 до 1000 %%, до двох знаків після коми' using errcode = '23514';
    end if;
    v := (e.value #>> '{}')::numeric;
    perform public.check_markup_percent(v);
    update public.usages set markup_percent = v
      where id = e.key::uuid and object_id = p_object_id and cancelled_at is null;
    if not found then
      raise exception 'Матеріал не знайдено на цьому об''єкті' using errcode = '23503';
    end if;
  end loop;
end;
$$;
revoke all on function public.apply_markup_percents(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. switch_object_to_markup: old-calculation active object → markup, one conscious action
-- ---------------------------------------------------------------------------

create function public.switch_object_to_markup(p_object_id uuid, p_price numeric, p_percents jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  o public.objects;
  missing int;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  select * into o from public.objects where id = p_object_id and owner_id = uid for update;
  if not found then
    raise exception 'Об''єкт не знайдено' using errcode = '23503';
  end if;
  if o.completed_at is not null then
    raise exception 'Об''єкт завершено — перейти на націнку не можна' using errcode = '23514';
  end if;
  if o.archived_at is not null then
    raise exception 'Об''єкт в архіві — поверніть його з архіву' using errcode = '23514';
  end if;
  if o.materials_billed then
    raise exception 'Об''єкт уже з націнкою' using errcode = '23514';
  end if;
  if p_price is null or p_price < 0 or p_price <> round(p_price, 2) then
    raise exception 'Вкажіть нову вартість робіт' using errcode = '23514';
  end if;
  -- a percent for EVERY active record, entered by the owner
  select count(*) into missing from public.usages u
    where u.object_id = o.id and u.cancelled_at is null
      and (p_percents is null or not (p_percents ? u.id::text));
  if missing > 0 then
    raise exception 'Вкажіть націнку для кожного записаного матеріалу' using errcode = '23514';
  end if;

  perform set_config('app.markup_switch', 'on', true);
  update public.objects set price = p_price, materials_billed = true where id = o.id;
  perform set_config('app.markup_switch', '', true);
  perform public.apply_markup_percents(o.id, p_percents);
end;
$$;
revoke all on function public.switch_object_to_markup(uuid, numeric, jsonb) from public, anon;
grant execute on function public.switch_object_to_markup(uuid, numeric, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. complete_object: stage 6 + markup per record (p_percents from the dialog, optional)
-- ---------------------------------------------------------------------------

drop function public.complete_object(uuid, numeric);

create function public.complete_object(p_object_id uuid, p_percents jsonb default null)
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
  v_total numeric(14, 2);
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
    raise exception 'Вкажіть вартість робіт, щоб завершити об''єкт' using errcode = '23514';
  end if;
  if p_percents is not null and p_percents <> '{}'::jsonb and not o.materials_billed then
    raise exception 'Об''єкт на старому розрахунку: націнки немає' using errcode = '23514';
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

  if o.materials_billed then
    if exists (select 1 from public.usages u
               where u.object_id = o.id and u.cancelled_at is null and u.markup_percent is null) then
      raise exception 'Вкажіть націнку для кожного матеріалу' using errcode = '23514';
    end if;
    select coalesce(sum(round(coalesce(u.total_cost, 0) * u.markup_percent / 100, 2)), 0) into v_markup
      from public.usages u where u.object_id = o.id and u.cancelled_at is null;
    v_total := o.price + v_materials + v_markup;
  else
    v_markup := null;  -- old calculation: the work price already includes the materials
    v_total := o.price;
  end if;

  update public.objects set
    completed_at = clock_timestamp(),  -- real moment (stage 6)
    final_price = v_total,
    final_materials_cost = v_materials,
    final_expenses_cost = v_expenses,
    final_markup_amount = v_markup,
    final_profit = v_total - v_materials - v_expenses,
    status_id = v_status
  where id = o.id;
end;
$$;

revoke all on function public.complete_object(uuid, jsonb) from public, anon;
grant execute on function public.complete_object(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. v_object_summary: as in 20261214120000, the markup from the records;
--     materials_billed instead of markup_percent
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
  (t.total_price - coalesce(p.paid, 0))::numeric as left_to_pay,
  coalesce(p.payments_count, 0) as payments_count,
  o.created_at,
  coalesce(e.expenses_total, 0)::numeric(14, 2) as expenses_total,
  (coalesce(m.materials_total, 0) + coalesce(e.expenses_total, 0))::numeric(14, 2) as cost_total,
  (t.total_price - coalesce(m.materials_total, 0) - coalesce(e.expenses_total, 0))::numeric
    as expected_profit,
  coalesce(m.materials_total, 0)::numeric(14, 2) as materials_total,
  o.materials_billed,
  k.markup_amount,
  k.materials_price,
  t.total_price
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
         sum(round(coalesce(us.total_cost, 0) * coalesce(us.markup_percent, 0) / 100, 2)) as markup_total
  from public.usages us
  where us.object_id = o.id and us.cancelled_at is null
) m on true
cross join lateral (
  select
    case
      when o.completed_at is not null then o.final_markup_amount
      when not o.materials_billed then null
      else coalesce(m.markup_total, 0)
    end::numeric(14, 2) as markup_amount,
    case
      when o.completed_at is not null then o.final_materials_cost + o.final_markup_amount
      when not o.materials_billed then null
      else coalesce(m.materials_total, 0) + coalesce(m.markup_total, 0)
    end::numeric(14, 2) as materials_price
) k
cross join lateral (
  select
    case
      when o.price is null then null
      when k.materials_price is null then o.price
      else o.price + k.materials_price
    end::numeric(14, 2) as total_price
) t;

revoke all on public.v_object_summary from anon, authenticated;
grant select on public.v_object_summary to authenticated;
