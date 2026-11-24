-- New Supabase projects do not grant table privileges to API roles automatically.
-- Grant exactly what stage 1 needs; RLS still limits rows to the owner. No DELETE.

grant usage on schema public to authenticated;

grant select on public.app_settings to authenticated;
grant update (company_name, phone, logo_path) on public.app_settings to authenticated;

grant select, insert, update on public.units to authenticated;
grant select, insert, update on public.object_statuses to authenticated;
grant select, insert, update on public.expense_categories to authenticated;
