-- Date of the last backup (migration 20261211195504_backup_reminder).
-- The owner can set app_settings.last_backup_at for themselves; another user can't touch it;
-- anon can't read or write it. One transaction, always rolled back. A failed check: "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000b1', 'authenticated', 'authenticated', 'backup-a@test.local'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated', 'backup-b@test.local');

-- owner A: starter data creates the settings row, the date starts empty and can be set
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true);
do $$
declare n int;
begin
  perform public.ensure_starter_data();
  if (select last_backup_at from public.app_settings) is not null then
    raise exception 'FAIL a new owner must start without a backup date';
  end if;
  update public.app_settings set last_backup_at = now();
  get diagnostics n = row_count;
  if n <> 1 or (select last_backup_at from public.app_settings) is null then
    raise exception 'FAIL the owner could not save the backup date';
  end if;
end $$;

-- user B: sees no row of A and changes nothing
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
do $$
declare n int;
begin
  update public.app_settings set last_backup_at = null
    where owner_id = '00000000-0000-4000-8000-0000000000b1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL another user changed the backup date'; end if;
end $$;
reset role;

do $$
begin
  if (select last_backup_at from public.app_settings
       where owner_id = '00000000-0000-4000-8000-0000000000b1') is null then
    raise exception 'FAIL the backup date of A was lost';
  end if;
  if has_column_privilege('anon', 'public.app_settings', 'last_backup_at', 'select')
     or has_column_privilege('anon', 'public.app_settings', 'last_backup_at', 'update') then
    raise exception 'FAIL anon has access to the backup date';
  end if;
  -- the app may only update this column, not created_at / starter flags
  if has_column_privilege('authenticated', 'public.app_settings', 'starter_data_created_at', 'update') then
    raise exception 'FAIL authenticated can change starter_data_created_at';
  end if;
end $$;

select 'backup_reminder: all checks passed' as result;

rollback;
