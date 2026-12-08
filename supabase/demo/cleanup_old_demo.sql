-- Remove the old demo data of ONE owner in the test project (maxfasad-crm-test only).
-- Not a migration: data only, the schema does not change. No BEGIN / COMMIT here — the wrapper runs
-- it in one transaction and decides: ROLLBACK (dry run) or COMMIT (only with the owner's consent).
--
-- The wrapper sets the owner first:  select set_config('demo.owner', '<auth user id>', true);
--
-- Removed (this owner only): stock history engine rows (batches, allocations, revaluations),
-- operation history, sales and their lines, stock adjustments, usages, purchases, estimate lines,
-- photos, payments, expenses, items, objects, clients.
-- Kept: the login (auth user), app_settings, dictionaries (units, expense categories, statuses).
-- The test units «літри» and «тубус» are hidden (not deleted).
--
-- DELETE is normally forbidden by the *_no_delete triggers (and estimate lines of a completed object by
-- estimate_lines_completed_lock; estimate_lines_changed would touch the object being deleted); they are disabled for these tables INSIDE this transaction only
-- (ALTER TABLE is transactional: any error or ROLLBACK restores them) and enabled again at the end.
-- Photo FILES in Storage are not touched (the test project has none; check storage.objects first).

do $$
declare
  me uuid := current_setting('demo.owner')::uuid;
  dict_before jsonb;
  dict_after jsonb;
  leftover_tables text;
begin
  if not exists (select 1 from auth.users where id = me) then
    raise exception 'Owner % not found', me;
  end if;

  dict_before := jsonb_build_object(
    'units', (select count(*) from public.units where owner_id = me),
    'categories', (select count(*) from public.expense_categories where owner_id = me),
    'statuses', (select count(*) from public.object_statuses where owner_id = me),
    'settings', (select count(*) from public.app_settings where owner_id = me));

  alter table public.operation_history disable trigger operation_history_no_delete;
  alter table public.sale_items disable trigger sale_items_no_delete;
  alter table public.sales disable trigger sales_no_delete;
  alter table public.stock_adjustments disable trigger stock_adjustments_no_delete;
  alter table public.usages disable trigger usages_no_delete;
  alter table public.purchases disable trigger purchases_no_delete;
  alter table public.client_payments disable trigger client_payments_no_delete;
  alter table public.expenses disable trigger expenses_no_delete;
  alter table public.items disable trigger items_no_delete;
  alter table public.objects disable trigger objects_no_delete;
  alter table public.clients disable trigger clients_no_delete;
  alter table public.estimate_lines disable trigger estimate_lines_completed_lock;
  -- deleting an estimate line marks its object «estimate changed», which objects_guard refuses for a
  -- completed object: not needed here, the objects are deleted too
  alter table public.estimate_lines disable trigger estimate_lines_changed;

  -- children first
  delete from public.stock_revaluations where owner_id = me;
  delete from public.stock_allocations where owner_id = me;
  delete from public.stock_layers where owner_id = me;
  delete from public.operation_history where owner_id = me;
  delete from public.sale_items where owner_id = me;
  delete from public.sales where owner_id = me;
  delete from public.stock_adjustments where owner_id = me;
  delete from public.usages where owner_id = me;
  delete from public.purchases where owner_id = me;
  delete from public.estimate_lines where owner_id = me;
  delete from public.object_photos where owner_id = me;
  delete from public.client_payments where owner_id = me;
  delete from public.expenses where owner_id = me;
  delete from public.items where owner_id = me;
  delete from public.objects where owner_id = me;
  delete from public.clients where owner_id = me;

  alter table public.operation_history enable trigger operation_history_no_delete;
  alter table public.sale_items enable trigger sale_items_no_delete;
  alter table public.sales enable trigger sales_no_delete;
  alter table public.stock_adjustments enable trigger stock_adjustments_no_delete;
  alter table public.usages enable trigger usages_no_delete;
  alter table public.purchases enable trigger purchases_no_delete;
  alter table public.client_payments enable trigger client_payments_no_delete;
  alter table public.expenses enable trigger expenses_no_delete;
  alter table public.items enable trigger items_no_delete;
  alter table public.objects enable trigger objects_no_delete;
  alter table public.clients enable trigger clients_no_delete;
  alter table public.estimate_lines enable trigger estimate_lines_completed_lock;
  alter table public.estimate_lines enable trigger estimate_lines_changed;

  -- test units: hidden, not deleted (nothing uses them any more)
  update public.units set is_hidden = true
    where owner_id = me and name in ('літри', 'тубус') and not is_hidden;

  -- checks: nothing is left in ANY of the 16 cleaned tables; dictionaries and settings are untouched
  select string_agg(t || ' ' || n, ', ') into leftover_tables from (values
      ('stock_revaluations', (select count(*) from public.stock_revaluations where owner_id = me)),
      ('stock_allocations', (select count(*) from public.stock_allocations where owner_id = me)),
      ('stock_layers', (select count(*) from public.stock_layers where owner_id = me)),
      ('operation_history', (select count(*) from public.operation_history where owner_id = me)),
      ('sale_items', (select count(*) from public.sale_items where owner_id = me)),
      ('sales', (select count(*) from public.sales where owner_id = me)),
      ('stock_adjustments', (select count(*) from public.stock_adjustments where owner_id = me)),
      ('usages', (select count(*) from public.usages where owner_id = me)),
      ('purchases', (select count(*) from public.purchases where owner_id = me)),
      ('estimate_lines', (select count(*) from public.estimate_lines where owner_id = me)),
      ('object_photos', (select count(*) from public.object_photos where owner_id = me)),
      ('client_payments', (select count(*) from public.client_payments where owner_id = me)),
      ('expenses', (select count(*) from public.expenses where owner_id = me)),
      ('items', (select count(*) from public.items where owner_id = me)),
      ('objects', (select count(*) from public.objects where owner_id = me)),
      ('clients', (select count(*) from public.clients where owner_id = me))) v(t, n)
    where n <> 0;
  if leftover_tables is not null then
    raise exception 'Cleanup left rows: %', leftover_tables;
  end if;
  dict_after := jsonb_build_object(
    'units', (select count(*) from public.units where owner_id = me),
    'categories', (select count(*) from public.expense_categories where owner_id = me),
    'statuses', (select count(*) from public.object_statuses where owner_id = me),
    'settings', (select count(*) from public.app_settings where owner_id = me));
  if dict_after <> dict_before then
    raise exception 'Dictionaries changed: % → %', dict_before, dict_after;
  end if;
  -- every trigger of the public tables is back (delete guards and the estimate lock)
  if exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
             where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
               and t.tgenabled = 'D') then
    raise exception 'A trigger stayed disabled';
  end if;
end $$;
