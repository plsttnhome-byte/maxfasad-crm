-- Stage 7: estimate (кошторис) and plan / fact.
-- docs/PLAN.md v15, sections 3, 6–8, 10 (scenario E) + owner decisions for stage 7:
--   Р1 objects.estimate_approved_at (last approval) + estimate_changed_at (last change of the client part,
--      including deletion of a line) — both stamped by the server;
--   Р2 material price = the item's average cost at the moment it is added, stored in the line;
--   Р4 completed and archived objects: the estimate is read-only (enforced here, not only in the UI);
--   one-time expense categories (category_id null + name) take part in plan / fact by normalized name.
-- The estimate is a plan, not an operation: it creates no money records, does not touch stock,
-- object cost, profit, final_* or stage 6 corrections, and is not written to operation_history.
-- DELETE is allowed for estimate_lines (plan v15, section 7) while the object is active.

-- ---------------------------------------------------------------------------
-- objects: approval / change stamps
-- estimate_agreed_at (stage 2) was never used by the app → renamed; its UPDATE grant stays.
-- estimate_changed_at is written only by the trigger on estimate_lines (no grant to users).
-- ---------------------------------------------------------------------------

alter table public.objects rename column estimate_agreed_at to estimate_approved_at;
alter table public.objects add column estimate_changed_at timestamptz;

-- ---------------------------------------------------------------------------
-- Estimate lines: one estimate per object, three sections
--   client   — name, unit, qty, price (2 decimals) → amount = round(qty × price, 2)   (printed)
--   material — item, qty, price (avg cost when added, 4 decimals) → amount = round(qty × price, 2)
--   expense  — permanent category (category_id, name = '') or one-time name (category_id null), amount
-- ---------------------------------------------------------------------------

create table public.estimate_lines (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  object_id uuid not null references public.objects (id),
  section text not null check (section in ('client', 'material', 'expense')),
  sort integer not null default 0,
  name text not null default '' check (char_length(name) <= 200),
  unit text not null default '' check (char_length(unit) <= 30),
  qty numeric(14, 3) check (qty > 0),
  price numeric(14, 4) check (price >= 0),
  item_id uuid references public.items (id),
  category_id uuid references public.expense_categories (id),
  amount numeric(14, 2) not null default 0 check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint estimate_lines_section_fields check (
    (section = 'client'
      and btrim(name) <> '' and qty is not null and price is not null and price = round(price, 2)
      and item_id is null and category_id is null)
    or (section = 'material'
      and item_id is not null and qty is not null and price is not null
      and category_id is null and name = '' and unit = '')
    or (section = 'expense'
      and item_id is null and qty is null and price is null and unit = '' and amount > 0
      and ((category_id is not null and name = '')
        or (category_id is null and btrim(name) <> '' and char_length(name) <= 60)))
  )
);
create index estimate_lines_owner_object_idx on public.estimate_lines (owner_id, object_id, section, sort);

/**
 * Estimate line checks (the completed / archived lock runs before, in trg_completed_object_lock):
 * - a line cannot be moved to another object or section;
 * - object, item, category belong to the owner;
 *   a new or changed item cannot be archived, a new or changed category cannot be hidden;
 * - name and unit are trimmed; amount = round(qty × price, 2) for client and material lines.
 */
create or replace function public.trg_estimate_line_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.object_id is distinct from old.object_id
      or new.section is distinct from old.section) then
    raise exception 'Рядок кошторису не можна перенести' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    perform 1 from public.objects o where o.id = new.object_id and o.owner_id = new.owner_id;
    if not found then
      raise exception 'Об''єкт не знайдено' using errcode = '23503';
    end if;
  end if;

  if new.item_id is not null and (tg_op = 'INSERT' or new.item_id is distinct from old.item_id) then
    perform 1 from public.items i
      where i.id = new.item_id and i.owner_id = new.owner_id and i.archived_at is null;
    if not found then
      raise exception 'Товар не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;

  if new.category_id is not null and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) then
    perform 1 from public.expense_categories c
      where c.id = new.category_id and c.owner_id = new.owner_id and not c.is_hidden;
    if not found then
      raise exception 'Категорію не знайдено або її сховано' using errcode = '23503';
    end if;
  end if;

  new.name := btrim(new.name);
  new.unit := btrim(new.unit);
  if new.section in ('client', 'material') and new.qty is not null and new.price is not null then
    new.amount := round(new.qty * new.price, 2);
  end if;
  return new;
end;
$$;

/**
 * Client part changed (insert, real update, delete) → objects.estimate_changed_at = now (real moment).
 * «Changed after approval» = estimate_changed_at > estimate_approved_at.
 * SECURITY DEFINER: users have no privilege on estimate_changed_at.
 */
create or replace function public.trg_estimate_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_object uuid := case when tg_op = 'DELETE' then old.object_id else new.object_id end;
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return null;
  end if;
  if (tg_op <> 'INSERT' and old.section = 'client') or (tg_op <> 'DELETE' and new.section = 'client') then
    update public.objects set estimate_changed_at = clock_timestamp() where id = v_object;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- trg_completed_object_lock: + estimate lines of a completed or archived object (read-only).
-- Expenses and usages branches are identical to stage 6 (20261126190726).
-- ---------------------------------------------------------------------------

create or replace function public.trg_completed_object_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_done boolean := false;
  new_done boolean := false;
  archived boolean := false;
  fixed_cols text[];
begin
  if tg_table_name = 'estimate_lines' then
    -- FOR SHARE waits for a running complete_object / archiving of the same object
    select o.completed_at is not null, o.archived_at is not null into old_done, archived
      from public.objects o
      where o.id = case when tg_op = 'INSERT' then new.object_id else old.object_id end
        and o.owner_id = case when tg_op = 'INSERT' then new.owner_id else old.owner_id end
      for share;
    if old_done then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
    if archived then
      raise exception 'Об''єкт в архіві: кошторис лише для перегляду' using errcode = '42501';
    end if;
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  -- FOR SHARE waits for a running complete_object on the same object
  if tg_op = 'UPDATE' and old.object_id is not null then
    select o.completed_at is not null into old_done
      from public.objects o where o.id = old.object_id for share;
  end if;
  if new.object_id is not null then
    select o.completed_at is not null into new_done
      from public.objects o where o.id = new.object_id for share;
  end if;

  if tg_table_name = 'expenses' then
    if new_done and (tg_op = 'INSERT' or not old_done) then
      raise exception 'Об''єкт завершено: нових витрат немає. Забуту витрату запишіть як загальну витрату поточного місяця'
        using errcode = '42501';
    end if;
    fixed_cols := array['amount', 'cancelled_at', 'cancel_reason', 'updated_at'];
    if tg_op = 'UPDATE' and old_done
       and (to_jsonb(new) - fixed_cols) is distinct from (to_jsonb(old) - fixed_cols) then
      raise exception 'Об''єкт завершено: у витраті можна змінити лише суму або скасувати її'
        using errcode = '42501';
    end if;
  else  -- usages
    if new_done and (tg_op = 'INSERT' or not old_done) then
      raise exception 'Об''єкт завершено: нових матеріалів немає. Змініть кількість у наявному записі'
        using errcode = '42501';
    end if;
    -- total_cost is written by recost_item (e.g. after an old purchase was changed) — allowed
    fixed_cols := array['qty', 'total_cost', 'cancelled_at', 'cancel_reason', 'updated_at'];
    if tg_op = 'UPDATE' and old_done
       and (to_jsonb(new) - fixed_cols) is distinct from (to_jsonb(old) - fixed_cols) then
      raise exception 'Об''єкт завершено: у матеріалі можна змінити лише кількість або скасувати запис'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger estimate_lines_completed_lock before insert or update or delete on public.estimate_lines
  for each row execute function public.trg_completed_object_lock();
create trigger estimate_lines_guard before insert or update on public.estimate_lines
  for each row execute function public.trg_estimate_line_guard();
create trigger estimate_lines_updated_at before update on public.estimate_lines
  for each row execute function public.trg_set_updated_at();
create trigger estimate_lines_changed after insert or update or delete on public.estimate_lines
  for each row execute function public.trg_estimate_changed();

-- ---------------------------------------------------------------------------
-- trg_object_guard (stage 2) + estimate approval:
-- - completed: estimate stamps are fixed too («кошторис незмінний»);
-- - archived (and staying archived): approval cannot change;
-- - approval needs at least one client line; the time is the server's real moment
--   (any value sent by the app is replaced), so it cannot be backdated.
-- Everything else is identical to stage 2.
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
    if new.price is distinct from old.price or new.status_id is distinct from old.status_id
       or new.completed_at is distinct from old.completed_at
       or new.final_price is distinct from old.final_price
       or new.final_materials_cost is distinct from old.final_materials_cost
       or new.final_expenses_cost is distinct from old.final_expenses_cost
       or new.final_profit is distinct from old.final_profit then
      raise exception 'Об''єкт завершено: вартість, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
    if new.estimate_approved_at is distinct from old.estimate_approved_at
       or new.estimate_changed_at is distinct from old.estimate_changed_at then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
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

  if tg_op = 'INSERT' or new.client_id is distinct from old.client_id then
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

-- ---------------------------------------------------------------------------
-- RLS and grants (owner only; DELETE allowed; system columns not writable)
-- ---------------------------------------------------------------------------

alter table public.estimate_lines enable row level security;

create policy "owner select" on public.estimate_lines for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.estimate_lines for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.estimate_lines for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "owner delete" on public.estimate_lines for delete to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.estimate_lines from anon, authenticated;
grant select, delete on public.estimate_lines to authenticated;
grant insert (object_id, section, sort, name, unit, qty, price, item_id, category_id, amount)
  on public.estimate_lines to authenticated;
grant update (sort, name, unit, qty, price, item_id, category_id, amount)
  on public.estimate_lines to authenticated;

-- ---------------------------------------------------------------------------
-- Plan / fact per object (security_invoker → RLS of the underlying tables applies).
-- Fact = not cancelled usages and expenses of the object (current values, so on a completed
-- object fact − final = stage 6 corrections). One row per key, full outer join:
--   material — item_id;
--   expense  — permanent category: category_id; one-time: 'once:' + normalized name
--              (trimmed, inner spaces collapsed, lower case) → «Риштування » = «риштування».
-- A key only in the plan has fact null, only in the fact has plan null («не було в плані»).
-- ---------------------------------------------------------------------------

create view public.v_object_plan_vs_fact
with (security_invoker = true)
as
with plan_mat as (
  select l.object_id, l.item_id, sum(l.qty) as qty, sum(l.amount) as amount
  from public.estimate_lines l
  where l.section = 'material'
  group by l.object_id, l.item_id
),
fact_mat as (
  select u.object_id, u.item_id, sum(u.qty) as qty, sum(u.total_cost) as amount
  from public.usages u
  where u.cancelled_at is null
  group by u.object_id, u.item_id
),
plan_exp as (
  select l.object_id,
         coalesce(l.category_id::text, 'once:' || lower(regexp_replace(btrim(l.name), '\s+', ' ', 'g'))) as key,
         l.category_id,
         min(l.name) as one_time_name,
         sum(l.amount) as amount
  from public.estimate_lines l
  where l.section = 'expense'
  group by 1, 2, 3
),
fact_exp as (
  select e.object_id,
         coalesce(e.category_id::text, 'once:' || lower(regexp_replace(btrim(e.category_name), '\s+', ' ', 'g'))) as key,
         e.category_id,
         min(e.category_name) as one_time_name,
         sum(e.amount) as amount
  from public.expenses e
  where e.object_id is not null and e.cancelled_at is null
  group by 1, 2, 3
)
select
  coalesce(pm.object_id, fm.object_id) as object_id,
  'material'::text as kind,
  coalesce(pm.item_id::text, fm.item_id::text) as key,
  coalesce(pm.item_id, fm.item_id) as item_id,
  null::uuid as category_id,
  null::text as one_time_name,
  pm.qty::numeric(14, 3) as plan_qty,
  pm.amount::numeric(14, 2) as plan_amount,
  fm.qty::numeric(14, 3) as fact_qty,
  fm.amount::numeric(14, 2) as fact_amount
from plan_mat pm
full join fact_mat fm on fm.object_id = pm.object_id and fm.item_id = pm.item_id
union all
select
  coalesce(pe.object_id, fe.object_id),
  'expense'::text,
  coalesce(pe.key, fe.key),
  null::uuid,
  coalesce(pe.category_id, fe.category_id),
  coalesce(pe.one_time_name, fe.one_time_name),
  null::numeric(14, 3),
  pe.amount::numeric(14, 2),
  null::numeric(14, 3),
  fe.amount::numeric(14, 2)
from plan_exp pe
full join fact_exp fe on fe.object_id = pe.object_id and fe.key = pe.key;

revoke all on public.v_object_plan_vs_fact from anon, authenticated;
grant select on public.v_object_plan_vs_fact to authenticated;

-- ---------------------------------------------------------------------------
-- Function privileges: trigger functions run only through their triggers
-- ---------------------------------------------------------------------------

revoke all on function public.trg_estimate_line_guard() from public, anon, authenticated;
revoke all on function public.trg_estimate_changed() from public, anon, authenticated;
revoke all on function public.trg_completed_object_lock() from public, anon, authenticated;
revoke all on function public.trg_object_guard() from public, anon, authenticated;
