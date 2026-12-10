-- Security audit (stage 2, 10.12.2026): remove privileges the CRM never uses.
-- Nothing here changes what the app can do: anon gets nothing in public, authenticated keeps
-- exactly the table/column/function rights granted by earlier migrations.

-- 1. rls_auto_enable() is an event-trigger function (Supabase turns RLS on for new tables).
--    Only the event trigger may run it; nobody needs to call it through the API.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

-- Trigger functions created before the function default was tightened: callable only as triggers
-- anyway, but keep PUBLIC off them like every other function.
revoke execute on function public.trg_forbid_delete() from public;
revoke execute on function public.trg_set_updated_at() from public;
revoke execute on function public.trg_status_guard() from public;

-- 2. Future tables, views and sequences created by postgres (every CRM migration) get no automatic
--    rights for anon / authenticated: each migration grants exactly what it needs.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from public, anon, authenticated;

-- 3. Leftover rights on existing objects (unused by the app).
revoke all on public.v_object_summary, public.v_stock_history from anon;
revoke truncate, references, trigger, maintain
  on public.v_object_summary, public.v_stock_history from authenticated;
revoke references, trigger, maintain
  on public.app_settings, public.expense_categories, public.object_statuses, public.units
  from authenticated;
