-- Stage 1 database checks. Runs in one transaction and always rolls back.
-- Usage: npm run db:test   (every failed check aborts with its message)

begin;

-- temporary test owner and a second "foreign" user, removed by the rollback
insert into auth.users (id, aud, role, email)
values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'stage1-owner@test.local'),
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'stage1-other@test.local');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

do $$
declare
  first_run boolean;
  second_run boolean;
  n int;
begin
  -- starter data is created exactly once
  first_run := public.ensure_starter_data();
  second_run := public.ensure_starter_data();
  if not first_run or second_run then
    raise exception 'FAIL starter: first=% second=%', first_run, second_run;
  end if;
  select count(*) into n from public.units;
  if n <> 10 then raise exception 'FAIL starter units: %', n; end if;
  select count(*) into n from public.object_statuses;
  -- 20261130183804: only «В роботі» and the system «Завершено»
  if n <> 2 then raise exception 'FAIL starter statuses: %', n; end if;
  if (select name from public.object_statuses where not is_completed) is distinct from 'В роботі' then
    raise exception 'FAIL starter ordinary status';
  end if;
  select count(*) into n from public.expense_categories;
  if n <> 9 then raise exception 'FAIL starter categories: %', n; end if;
  select count(*) into n from public.object_statuses where is_completed;
  if n <> 1 then raise exception 'FAIL one completed status: %', n; end if;
  -- 20261130183804: no starter category requires a title (the flag stays — set in Settings)
  select count(*) into n from public.expense_categories where requires_title;
  if n <> 0 then raise exception 'FAIL requires_title categories: %', n; end if;

  -- statuses cannot be deleted. Expense categories: an unused one can be deleted since
  -- migration 20261129192414 (owner decision); used ones only hidden — expense_category_delete.sql
  begin
    delete from public.object_statuses;
    raise exception 'FAIL delete status allowed';
  exception when insufficient_privilege then null;
  end;

  -- hide / rename / reorder / restore is allowed
  update public.expense_categories set is_hidden = true, name = 'Реклама і банери', sort = 20
    where name = 'Реклама';
  update public.expense_categories set is_hidden = false where name = 'Реклама і банери';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL category update'; end if;

  -- system status: rename allowed, hide / unset / create forbidden
  update public.object_statuses set name = 'Готово' where is_completed;
  begin
    update public.object_statuses set is_hidden = true where is_completed;
    raise exception 'FAIL hide completed status allowed';
  exception when insufficient_privilege or check_violation then null;
  end;
  begin
    update public.object_statuses set is_completed = false where is_completed;
    raise exception 'FAIL unset completed status allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.object_statuses (name, is_completed) values ('Друге завершено', true);
    raise exception 'FAIL second completed status allowed';
  exception when insufficient_privilege then null;
  end;
  insert into public.object_statuses (name, sort) values ('Пауза', 6);

  -- duplicate names (case-insensitive) rejected
  begin
    insert into public.units (name) values ('ШТ');
    raise exception 'FAIL duplicate unit allowed';
  exception when unique_violation then null;
  end;

  -- settings: company fields editable, system column not
  update public.app_settings set company_name = 'MaxFasad', phone = '+380000000000';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL settings update'; end if;
  begin
    update public.app_settings set starter_data_created_at = null;
    raise exception 'FAIL starter flag writable';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- another user sees nothing of the first one and cannot write into it
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
declare
  n int;
begin
  select count(*) into n from public.expense_categories;
  if n <> 0 then raise exception 'FAIL foreign rows visible: %', n; end if;
  update public.units set name = 'x';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL foreign rows updatable'; end if;
  begin
    insert into public.units (owner_id, name)
      values ('00000000-0000-4000-8000-000000000001', 'чуже');
    raise exception 'FAIL insert for another owner allowed';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- anonymous visitor cannot read or call anything
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

do $$
begin
  begin
    perform 1 from public.units;
    raise exception 'FAIL anon can read units';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ensure_starter_data();
    raise exception 'FAIL anon can call ensure_starter_data';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select 'stage1: all checks passed' as result;

rollback;
