-- One-time expense category: a name stored only in the expense itself, never in expense_categories.
-- Every expense has exactly one kind of category:
--   permanent — category_id set,  category_name = ''
--   one-time  — category_id null, category_name = the typed name
-- Existing rows all have category_id and get category_name = '' → they already satisfy the rule.
-- Money rules are untouched: amount, date and object_id work exactly as before.

alter table public.expenses alter column category_id drop not null;

alter table public.expenses
  add column category_name text not null default '' check (char_length(category_name) <= 60);

alter table public.expenses add constraint expenses_category_kind check (
  (category_id is not null and category_name = '')
  or (category_id is null and btrim(category_name) <> '')
);

-- Suggestions of earlier one-time names (owner's own rows only — RLS on expenses).
create index expenses_owner_category_name_idx
  on public.expenses (owner_id, lower(category_name)) where category_id is null;

/**
 * Expense checks (stage 3) + one-time category:
 * - not created as cancelled;
 * - one-time name is trimmed (the table constraint requires it to be non-empty);
 * - permanent category: belongs to the owner; a new or changed category cannot be hidden;
 *   «what exactly was bought» is required when the category asks for it;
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

  new.category_name := btrim(new.category_name);

  if new.category_id is not null then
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
  elsif new.category_name = '' then
    raise exception 'Виберіть категорію або вкажіть разову назву' using errcode = '23514';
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

revoke all on function public.trg_expense_guard() from public, anon, authenticated;

grant insert (category_name) on public.expenses to authenticated;
grant update (category_name) on public.expenses to authenticated;
