-- Two ways to price a material record for the client (owner decision 15.12.2026), on top of
-- 20261214180000 (markup per record):
--   «Відсоток»          — usages.markup_percent (as before): client = cost + round(cost × % / 100, 2);
--   «Ціна для клієнта»  — usages.client_unit_price, per unit (bag, metre, pack):
--                         client = round(qty × unit price, 2); markup = client − cost (may be negative:
--                         below cost is allowed, the app warns).
-- A record has one of the two (or neither on an old-calculation object). The FIFO cost
-- (usages.total_cost, recost_item) is unchanged: with a percent the client amount follows the cost; with
-- a unit price the client amount follows only the quantity, the markup absorbs cost changes.
--
-- Completion: final_markup_amount = Σ (client − cost) of the active records, fixed to the kopeck, and
-- objects.final_materials keeps the breakdown per record at that moment (for the «Огляд» of a completed
-- object). After completion the total for the client stays fixed in both ways: a qty change changes only
-- the cost and the profit (stage 6 corrections) — agreed 15.12.2026.
--
-- No data changes: new columns are empty (old records keep their percent, old objects stay as they are),
-- so backups of every earlier version restore as before.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

alter table public.usages
  add column client_unit_price numeric(14, 2) check (client_unit_price >= 0),
  add constraint usages_one_markup_way check (markup_percent is null or client_unit_price is null);

alter table public.objects
  add column final_materials jsonb,
  add constraint objects_final_materials_completed check (final_materials is null or completed_at is not null);

-- ---------------------------------------------------------------------------
-- 2. Client amount of one record (the same rule in the view, the completion and the app)
-- ---------------------------------------------------------------------------

create function public.usage_client_amount(p_cost numeric, p_qty numeric, p_percent numeric, p_unit_price numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_unit_price is not null then round(p_qty * p_unit_price, 2)
    when p_percent is not null then coalesce(p_cost, 0) + round(coalesce(p_cost, 0) * p_percent / 100, 2)
    else coalesce(p_cost, 0)
  end
$$;
revoke all on function public.usage_client_amount(numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.usage_client_amount(numeric, numeric, numeric, numeric) to authenticated;

create function public.check_client_unit_price(p numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null or p < 0 or p > 999999999999.99 or p <> round(p, 2) then
    raise exception 'Ціна для клієнта — від 0 грн, до копійок' using errcode = '23514';
  end if;
end;
$$;
revoke all on function public.check_client_unit_price(numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. trg_object_guard: copy of 20261214180000 + final_materials fixed after completion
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
       or new.final_markup_amount is distinct from old.final_markup_amount
       or new.final_materials is distinct from old.final_materials then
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
-- 4. save_usage: 20261214180000 + p_client_unit_price
--    billed object: a sent percent → «Відсоток»; a sent unit price → «Ціна для клієнта»; both → error;
--    neither → the record keeps its own way (a new record / one moved from an old object: default %).
--    Old-calculation object: neither may be sent.
-- ---------------------------------------------------------------------------

drop function public.save_usage(uuid, date, uuid, uuid, numeric, text, numeric);

create function public.save_usage(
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
  v_billed boolean;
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

  select o.materials_billed into v_billed from public.objects o
    where o.id = p_object_id and o.owner_id = uid;
  if not coalesce(v_billed, false) then
    if p_markup_percent is not null or p_client_unit_price is not null then
      raise exception 'Об''єкт на старому розрахунку: вартість робіт уже включає матеріали, націнки немає'
        using errcode = '23514';
    end if;
  elsif p_client_unit_price is not null then
    perform public.check_client_unit_price(p_client_unit_price);
    v_price := p_client_unit_price;
  elsif p_markup_percent is not null then
    perform public.check_markup_percent(p_markup_percent);
    v_percent := p_markup_percent;
  elsif p_id is not null and (old_rec.markup_percent is not null or old_rec.client_unit_price is not null) then
    v_percent := old_rec.markup_percent;
    v_price := old_rec.client_unit_price;
  else
    v_percent := public.default_markup_percent();
    if v_percent is null then
      raise exception 'Вкажіть націнку на матеріал' using errcode = '23514';
    end if;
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

revoke all on function public.save_usage(uuid, date, uuid, uuid, numeric, text, numeric, numeric)
  from public, anon;
grant execute on function public.save_usage(uuid, date, uuid, uuid, numeric, text, numeric, numeric)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5. apply_markup_percents (completion dialog, switch): {usage_id: value}, value =
--    a number (percent, as before) | {"percent": n} | {"price": n} (client price per unit)
-- ---------------------------------------------------------------------------

create or replace function public.apply_markup_percents(p_object_id uuid, p_percents jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e record;
  v_percent numeric;
  v_price numeric;
begin
  if p_percents is null then
    return;
  end if;
  if jsonb_typeof(p_percents) <> 'object' then
    raise exception 'Невідомі параметри' using errcode = '22023';
  end if;
  for e in select key, value from jsonb_each(p_percents) loop
    v_percent := null;
    v_price := null;
    if jsonb_typeof(e.value) = 'number' then
      v_percent := (e.value #>> '{}')::numeric;
    elsif jsonb_typeof(e.value) = 'object' and jsonb_typeof(e.value -> 'percent') = 'number'
          and not (e.value ? 'price') then
      v_percent := (e.value ->> 'percent')::numeric;
    elsif jsonb_typeof(e.value) = 'object' and jsonb_typeof(e.value -> 'price') = 'number'
          and not (e.value ? 'percent') then
      v_price := (e.value ->> 'price')::numeric;
    else
      raise exception 'Вкажіть або відсоток, або ціну для клієнта' using errcode = '23514';
    end if;
    if v_price is not null then
      perform public.check_client_unit_price(v_price);
    else
      perform public.check_markup_percent(v_percent);
    end if;
    update public.usages set markup_percent = v_percent, client_unit_price = v_price
      where id = e.key::uuid and object_id = p_object_id and cancelled_at is null;
    if not found then
      raise exception 'Матеріал не знайдено на цьому об''єкті' using errcode = '23503';
    end if;
  end loop;
end;
$$;
revoke all on function public.apply_markup_percents(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. complete_object: 20261214180000 with the client amount per record + the breakdown snapshot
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
  v_total numeric(14, 2);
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
               where u.object_id = o.id and u.cancelled_at is null
                 and u.markup_percent is null and u.client_unit_price is null) then
      raise exception 'Вкажіть націнку або ціну для клієнта для кожного матеріалу' using errcode = '23514';
    end if;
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
    v_total := o.price + v_materials + v_markup;
  else
    v_markup := null;  -- old calculation: the work price already includes the materials
    v_breakdown := null;
    v_total := o.price;
  end if;

  update public.objects set
    completed_at = clock_timestamp(),  -- real moment (stage 6)
    final_price = v_total,
    final_materials_cost = v_materials,
    final_expenses_cost = v_expenses,
    final_markup_amount = v_markup,
    final_materials = v_breakdown,
    final_profit = v_total - v_materials - v_expenses,
    status_id = v_status
  where id = o.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. v_object_summary: the markup of an active billed object = Σ (client − cost) of its records
--    (same columns as 20261214180000 — create or replace keeps grants)
-- ---------------------------------------------------------------------------

create or replace view public.v_object_summary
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
         sum(public.usage_client_amount(us.total_cost, us.qty, us.markup_percent, us.client_unit_price)
             - coalesce(us.total_cost, 0)) as markup_total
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
