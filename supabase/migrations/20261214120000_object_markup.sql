-- Markup on materials (owner request 14.12.2026).
--
-- Model:
--   objects.price            — cost of the WORK only (unchanged column, label «Вартість робіт»);
--   objects.markup_percent   — markup on stock materials of this object, 0…1000 %, 2 decimals;
--                              NULL = old calculation: the work price already includes the materials
--                              (every object that exists before this migration; nothing about it changes);
--   materials for the client = materials at cost (Σ usages.total_cost, FIFO, unchanged)
--                              + markup, markup = round(materials × percent / 100, 2) — once, on the sum;
--   total for the client     = price + materials for the client           (NULL percent: = price);
--   profit                   = total − materials − expenses = price + markup − expenses.
-- Purchase prices, FIFO and usages.total_cost do not change.
--
-- Default: app_settings.default_markup_percent (30). A new object gets it through the column default
-- (public.default_markup_percent()); changing the setting affects only new objects. Every object keeps
-- its own percent; it can be changed while the object is not completed (also from NULL to a percent:
-- then the work price is the work only). Back to NULL is not allowed.
--
-- Completion (complete_object, optional p_markup_percent — the percent chosen in the dialog):
--   final_markup_percent / final_markup_amount — fixed to the kopeck (NULL for the old calculation);
--   final_price = total for the client = price + final_materials_cost + final_markup_amount;
--   final_profit = final_price − final_materials_cost − final_expenses_cost.
-- After completion the total for the client stays fixed: a qty change of a material changes only the cost
-- (stage 6 corrections, profit), not final_markup_amount; a work price correction
-- (correct_completed_price) changes the total by the same amount. v_operations is unchanged:
-- completion revenue = final_price, profit = final_profit, so finance counts the markup exactly once.

-- ---------------------------------------------------------------------------
-- Settings: default markup
-- ---------------------------------------------------------------------------

alter table public.app_settings
  add column default_markup_percent numeric(6, 2) not null default 30
    check (default_markup_percent between 0 and 1000);
grant update (default_markup_percent) on public.app_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Objects: own percent + fixed result
-- Existing rows get NULL (old calculation) — no UPDATE of existing data.
-- ---------------------------------------------------------------------------

alter table public.objects
  add column markup_percent numeric(6, 2) check (markup_percent between 0 and 1000),
  add column final_markup_percent numeric(6, 2),
  add column final_markup_amount numeric(14, 2),
  add constraint objects_final_markup_together check (
    (final_markup_percent is null) = (final_markup_amount is null)
    and (final_markup_percent is null or completed_at is not null)
  );

-- default of a new object = the owner's setting; NULL when there is no signed-in owner or no settings row
-- (e.g. a restore of an older backup run as postgres → old calculation, as it was)
create or replace function public.default_markup_percent()
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select s.default_markup_percent from public.app_settings s where s.owner_id = auth.uid()
$$;
revoke all on function public.default_markup_percent() from public, anon;
grant execute on function public.default_markup_percent() to authenticated;

alter table public.objects alter column markup_percent set default public.default_markup_percent();

grant insert (markup_percent) on public.objects to authenticated;
grant update (markup_percent) on public.objects to authenticated;

-- ---------------------------------------------------------------------------
-- trg_object_guard: exact copy of 20261208045119 plus the markup checks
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
       or new.markup_percent is distinct from old.markup_percent
       or new.final_markup_percent is distinct from old.final_markup_percent
       or new.final_markup_amount is distinct from old.final_markup_amount then
      raise exception 'Об''єкт завершено: вартість, націнка, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
    if new.estimate_approved_at is distinct from old.estimate_approved_at
       or new.estimate_changed_at is distinct from old.estimate_changed_at then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
  end if;

  -- markup: the old calculation can be switched to a markup, not back
  if tg_op = 'UPDATE' and old.markup_percent is not null and new.markup_percent is null then
    raise exception 'Вкажіть націнку на матеріали (можна 0 %%)' using errcode = '23514';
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
-- complete_object: stage 6 + markup. The old one-argument version is replaced (a call with only
-- p_object_id still works through the default).
-- ---------------------------------------------------------------------------

drop function public.complete_object(uuid);

create function public.complete_object(p_object_id uuid, p_markup_percent numeric default null)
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
  v_percent numeric(6, 2);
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
  if p_markup_percent is not null
     and (p_markup_percent < 0 or p_markup_percent > 1000 or p_markup_percent <> round(p_markup_percent, 2)) then
    raise exception 'Націнка — від 0 до 1000 %%, до двох знаків після коми' using errcode = '23514';
  end if;

  select coalesce(sum(u.total_cost), 0) into v_materials
    from public.usages u where u.object_id = o.id and u.cancelled_at is null;
  select coalesce(sum(e.amount), 0) into v_expenses
    from public.expenses e where e.object_id = o.id and e.cancelled_at is null;
  select s.id into v_status from public.object_statuses s
    where s.owner_id = uid and s.is_completed limit 1;
  if v_status is null then
    raise exception 'Немає системного статусу «Завершено»' using errcode = '23503';
  end if;

  v_percent := coalesce(p_markup_percent, o.markup_percent);
  if v_percent is null then
    -- old calculation: the work price already includes the materials
    v_markup := null;
    v_total := o.price;
  else
    v_markup := round(v_materials * v_percent / 100, 2);
    v_total := o.price + v_materials + v_markup;
  end if;

  update public.objects set
    markup_percent = v_percent,
    completed_at = clock_timestamp(),  -- real moment (stage 6)
    final_price = v_total,
    final_materials_cost = v_materials,
    final_expenses_cost = v_expenses,
    final_markup_percent = v_percent,
    final_markup_amount = v_markup,
    final_profit = v_total - v_materials - v_expenses,
    status_id = v_status
  where id = o.id;
end;
$$;

revoke all on function public.complete_object(uuid, numeric) from public, anon;
grant execute on function public.complete_object(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- v_object_summary: identical to 20261130183804 except
--   left_to_pay / expected_profit — from the total for the client (not the work price);
--   new columns at the end: markup_percent, markup_amount, materials_price, total_price.
-- Active object: markup from the current materials and the object's percent.
-- Completed object: the fixed markup; total = current work price (corrections included)
--   + fixed materials for the client; the old calculation: total = price.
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
  (t.total_price - coalesce(p.paid, 0))::numeric as left_to_pay,  -- plain numeric, as before
  coalesce(p.payments_count, 0) as payments_count,
  o.created_at,
  coalesce(e.expenses_total, 0)::numeric(14, 2) as expenses_total,
  (coalesce(m.materials_total, 0) + coalesce(e.expenses_total, 0))::numeric(14, 2) as cost_total,
  (t.total_price - coalesce(m.materials_total, 0) - coalesce(e.expenses_total, 0))::numeric  -- as before
    as expected_profit,
  coalesce(m.materials_total, 0)::numeric(14, 2) as materials_total,
  o.markup_percent,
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
  select sum(us.total_cost) as materials_total
  from public.usages us
  where us.object_id = o.id and us.cancelled_at is null
) m on true
cross join lateral (
  select
    case
      when o.completed_at is not null then o.final_markup_amount
      when o.markup_percent is null then null
      else round(coalesce(m.materials_total, 0) * o.markup_percent / 100, 2)
    end::numeric(14, 2) as markup_amount,
    case
      when o.completed_at is not null then o.final_materials_cost + o.final_markup_amount
      when o.markup_percent is null then null
      else coalesce(m.materials_total, 0) + round(coalesce(m.materials_total, 0) * o.markup_percent / 100, 2)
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

grant select on public.v_object_summary to authenticated;
