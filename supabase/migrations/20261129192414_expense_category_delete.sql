-- Delete an expense category only if it was never used; otherwise it can only be hidden (is_hidden).
-- «Used» = referenced by any expense (cancelled ones too), any estimate line, or any expense history row
-- (old or new values), so old records and their history always keep a real category name.
-- Replaces trg_forbid_delete on this table only; other dictionaries and operations stay undeletable.
-- ensure_starter_data() runs once per owner (app_settings.starter_data_created_at), so deleted
-- starter categories are never re-created.

drop trigger expense_categories_no_delete on public.expense_categories;

create or replace function public.trg_category_delete_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.expenses e where e.category_id = old.id)
     or exists (select 1 from public.estimate_lines l where l.category_id = old.id)
     or exists (select 1 from public.operation_history h
                where h.table_name = 'expenses'
                  and (h.old_values ->> 'category_id' = old.id::text
                       or h.new_values ->> 'category_id' = old.id::text)) then
    raise exception 'Категорія вже використовується — її можна лише сховати' using errcode = '23503';
  end if;
  return old;
end;
$$;

create trigger expense_categories_delete_guard before delete on public.expense_categories
  for each row execute function public.trg_category_delete_guard();

create policy "owner delete" on public.expense_categories for delete to authenticated
  using (owner_id = (select auth.uid()));
grant delete on public.expense_categories to authenticated;
revoke all on function public.trg_category_delete_guard() from public, anon, authenticated;
