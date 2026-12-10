-- Privileges after migration 20261210191215_security_grants (security audit, stage 2).
-- anon reaches nothing in public; authenticated keeps only select/insert/update/delete-type rights;
-- rls_auto_enable() is not callable by anon / authenticated but still turns RLS on for a new table;
-- a new table gets no rights for anon / authenticated. One transaction, always rolled back.
-- A failed check: "FAIL …".

begin;

do $$
declare
  r record;
  bad text;
begin
  -- anon: no right at all on any table, view or sequence in public
  select string_agg(c.relname || ':' || a.privilege_type, ', ') into bad
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a
   where n.nspname = 'public' and a.grantee = 'anon'::regrole;
  if bad is not null then raise exception 'FAIL anon still has: %', bad; end if;

  -- authenticated: no TRUNCATE / REFERENCES / TRIGGER / MAINTAIN anywhere in public
  select string_agg(c.relname || ':' || a.privilege_type, ', ') into bad
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a
   where n.nspname = 'public' and a.grantee = 'authenticated'::regrole
     and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN');
  if bad is not null then raise exception 'FAIL authenticated still has: %', bad; end if;

  -- functions: none executable by PUBLIC or anon; rls_auto_enable not by authenticated either
  select string_agg(p.proname, ', ') into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and (has_function_privilege('anon', p.oid, 'execute')
          or (p.proname = 'rls_auto_enable' and has_function_privilege('authenticated', p.oid, 'execute')));
  if bad is not null then raise exception 'FAIL callable without need: %', bad; end if;

  -- the app keeps its rights (spot checks)
  if not has_table_privilege('authenticated', 'public.v_object_summary', 'select')
     or not has_table_privilege('authenticated', 'public.v_stock_history', 'select')
     or not has_table_privilege('authenticated', 'public.units', 'insert')
     or not has_table_privilege('authenticated', 'public.expense_categories', 'delete')
     or not has_function_privilege('authenticated', 'public.save_purchase(uuid, date, uuid, numeric, numeric, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.ensure_starter_data()', 'execute') then
    raise exception 'FAIL the app lost a right it needs';
  end if;
end $$;

-- a new table: the event trigger still enables RLS, and anon / authenticated get nothing
create table public.zz_security_grants_probe (id int);
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.zz_security_grants_probe'::regclass) then
    raise exception 'FAIL rls_auto_enable did not enable RLS on a new table';
  end if;
  if has_table_privilege('anon', 'public.zz_security_grants_probe', 'select')
     or has_table_privilege('authenticated', 'public.zz_security_grants_probe', 'select')
     or has_table_privilege('anon', 'public.zz_security_grants_probe', 'truncate')
     or has_table_privilege('authenticated', 'public.zz_security_grants_probe', 'truncate') then
    raise exception 'FAIL a new table got rights for anon / authenticated';
  end if;
end $$;

-- calling rls_auto_enable() through the API roles is refused
set local role anon;
do $$
begin
  perform public.rls_auto_enable();
  raise exception 'FAIL anon could call rls_auto_enable()';
exception when insufficient_privilege then null;
end $$;
reset role;
set local role authenticated;
do $$
begin
  perform public.rls_auto_enable();
  raise exception 'FAIL authenticated could call rls_auto_enable()';
exception when insufficient_privilege then null;
end $$;
reset role;

select 'security_grants: all checks passed' as result;

rollback;
