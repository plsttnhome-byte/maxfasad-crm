-- Stage 3: expenses, object cost and expected profit.
-- docs/PLAN.md v15, sections 3–4, 6–8, 10. Expenses are operations: changed in place, cancelled, never deleted.
-- The completed-object lock (trg_completed_object_lock) comes in stage 6 together with complete_object().

-- ---------------------------------------------------------------------------
-- Expenses (with object_id → object cost; without → general business expense)
-- ---------------------------------------------------------------------------

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  date date not null,
  amount numeric(14, 2) not null check (amount > 0),
  category_id uuid not null references public.expense_categories (id),
  object_id uuid references public.objects (id),
  title text not null default '' check (char_length(title) <= 200),
  comment text not null default '' check (char_length(comment) <= 500),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index expenses_owner_object_idx on public.expenses (owner_id, object_id);
create index expenses_owner_date_idx on public.expenses (owner_id, date);
create index expenses_owner_category_idx on public.expenses (owner_id, category_id);

/**
 * Expense checks:
 * - not created as cancelled;
 * - category belongs to the owner; a new or changed category cannot be hidden;
 * - «what exactly was bought» is required when the category asks for it;
 * - object (if any) belongs to the owner; a new or changed object cannot be archived;
 * - business date 01.01.2020 … today (Kyiv).
 */
create or replace function public.trg_expense_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  cat record;
begin
  if tg_op = 'INSERT' and new.cancelled_at is not null then
    raise exception 'Нову витрату не можна створити скасованою' using errcode = '23514';
  end if;

  select c.* into cat from public.expense_categories c
    where c.id = new.category_id and c.owner_id = new.owner_id;
  if not found then
    raise exception 'Категорію не знайдено' using errcode = '23503';
  end if;
  if (tg_op = 'INSERT' or new.category_id is distinct from old.category_id) and cat.is_hidden then
    raise exception 'Категорію сховано — оберіть іншу' using errcode = '23503';
  end if;
  if (tg_op = 'INSERT' or new.category_id is distinct from old.category_id
      or new.title is distinct from old.title)
     and cat.requires_title and btrim(new.title) = '' then
    raise exception 'Вкажіть, що саме купили' using errcode = '23514';
  end if;

  if new.object_id is not null and (tg_op = 'INSERT' or new.object_id is distinct from old.object_id) then
    perform 1 from public.objects o
      where o.id = new.object_id and o.owner_id = new.owner_id and o.archived_at is null;
    if not found then
      raise exception 'Об''єкт не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;

  if tg_op = 'INSERT' or new.date is distinct from old.date then
    perform public.check_business_date(new.date);
  end if;
  return new;
end;
$$;

create trigger expenses_guard before insert or update on public.expenses
  for each row execute function public.trg_expense_guard();
create trigger expenses_history before update on public.expenses
  for each row execute function public.trg_history_log();
create trigger expenses_updated_at before update on public.expenses
  for each row execute function public.trg_set_updated_at();
create trigger expenses_no_delete before delete on public.expenses
  for each row execute function public.trg_forbid_delete();

-- ---------------------------------------------------------------------------
-- RLS and grants (owner only; no DELETE; system columns not writable)
-- ---------------------------------------------------------------------------

alter table public.expenses enable row level security;

create policy "owner select" on public.expenses for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner insert" on public.expenses for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "owner update" on public.expenses for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

revoke all on public.expenses from anon, authenticated;
grant select on public.expenses to authenticated;
grant insert (date, amount, category_id, object_id, title, comment) on public.expenses to authenticated;
grant update (date, amount, category_id, object_id, title, comment, cancelled_at, cancel_reason)
  on public.expenses to authenticated;

revoke all on function public.trg_expense_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Object summary: existing columns unchanged, new ones appended.
-- cost_total = expenses now; stage 4 adds used materials to it (and a materials_total column).
-- expected_profit = price − cost_total (null without price). Margin is computed in src/lib/calc.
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
  case when o.price is null then null else (o.price - coalesce(p.paid, 0))::numeric(14, 2) end as left_to_pay,
  coalesce(p.payments_count, 0) as payments_count,
  o.created_at,
  coalesce(e.expenses_total, 0)::numeric(14, 2) as expenses_total,
  coalesce(e.expenses_total, 0)::numeric(14, 2) as cost_total,
  case when o.price is null then null
       else (o.price - coalesce(e.expenses_total, 0))::numeric(14, 2) end as expected_profit
from public.objects o
join public.clients c on c.id = o.client_id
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
) e on true;

grant select on public.v_object_summary to authenticated;
