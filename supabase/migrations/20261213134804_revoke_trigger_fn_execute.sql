-- Found by the restore check on a clean project (13.12.2026): in a NEW Supabase project the default
-- privileges give anon / authenticated their own EXECUTE on the three trigger functions of stage 1,
-- and 20261210191215_security_grants revoked it only from PUBLIC. Trigger functions can be run only
-- as triggers, so nothing was reachable — but no function should be callable by anon.
-- On a database where these rights are already gone (the test project) this changes nothing.
revoke execute on function public.trg_forbid_delete() from anon, authenticated;
revoke execute on function public.trg_set_updated_at() from anon, authenticated;
revoke execute on function public.trg_status_guard() from anon, authenticated;
