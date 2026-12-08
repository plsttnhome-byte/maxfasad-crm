-- Stage 3 database checks: expenses, object cost, expected profit.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000003a1', 'authenticated', 'authenticated', 'stage3-a@test.local'),
  ('00000000-0000-4000-8000-0000000003b2', 'authenticated', 'authenticated', 'stage3-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

-- ===================== user B: own data to attack later =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000003b2","role":"authenticated"}', true);

do $$
declare c uuid; o uuid; cat uuid; e uuid;
begin
  perform public.ensure_starter_data();
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'вул. Б, 1', 'вул. Б, 1', 50000)
    returning id into o;
  select id into cat from public.expense_categories where name = 'Оренда';
  insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 700, cat, o)
    returning id into e;
  insert into t_ids values ('b_object', o), ('b_category', cat), ('b_expense', e);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000003a1","role":"authenticated"}', true);

do $$
declare
  c uuid; o uuid; o2 uuid; o_arch uuid; e uuid; g uuid; n int; h record;
  transport uuid; rent uuid; tools uuid; ads uuid; own_cat uuid;
  b_object uuid := (select v from t_ids where k = 'b_object');
  b_category uuid := (select v from t_ids where k = 'b_category');
  b_expense uuid := (select v from t_ids where k = 'b_expense');
begin
  perform public.ensure_starter_data();
  select id into transport from public.expense_categories where name = 'Транспорт / паливо';
  select id into rent from public.expense_categories where name = 'Оренда';
  select id into tools from public.expense_categories where name = 'Інструменти та дрібні матеріали';
  select id into ads from public.expense_categories where name = 'Реклама';

  insert into public.clients (name) values ('Петро Коваль') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'вул. Шевченка 12', 'вул. Шевченка 12', 100000)
    returning id into o;
  insert into public.objects (client_id, address, name) values (c, 'вул. Франка 3', 'вул. Франка 3')
    returning id into o2;
  insert into public.objects (client_id, address, name) values (c, 'Архівна 1', 'Архівна 1') returning id into o_arch;
  update public.objects set archived_at = now() where id = o_arch;

  -- no expenses yet: cost 0, expected profit = price; no price → null
  select * into h from public.v_object_summary where id = o;
  if h.expenses_total <> 0 or h.cost_total <> 0 or h.expected_profit <> 100000 then
    raise exception 'FAIL empty summary % % %', h.expenses_total, h.cost_total, h.expected_profit;
  end if;
  select * into h from public.v_object_summary where id = o2;
  if h.expected_profit is not null then raise exception 'FAIL expected profit without price'; end if;

  -- object expense: profit updates immediately
  insert into public.expenses (date, amount, category_id, object_id, comment)
    values (public.kyiv_today(), 1500, transport, o, 'бус') returning id into e;
  insert into public.expenses (date, amount, category_id, object_id)
    values (public.kyiv_today() - 2, 800, rent, o);
  select * into h from public.v_object_summary where id = o;
  if h.expenses_total <> 2300 or h.cost_total <> 2300 or h.expected_profit <> 97700 then
    raise exception 'FAIL summary after expenses % %', h.expenses_total, h.expected_profit;
  end if;

  -- general expense (no object) does not change any object
  insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 2000, ads) returning id into g;
  select * into h from public.v_object_summary where id = o;
  if h.expenses_total <> 2300 or h.expected_profit <> 97700 then
    raise exception 'FAIL general expense changed object: %', h.expected_profit;
  end if;
  select count(*) into n from public.expenses where object_id is null and cancelled_at is null;
  if n <> 1 then raise exception 'FAIL general expense count %', n; end if;

  -- payments never change profit
  insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today(), 50000);
  select * into h from public.v_object_summary where id = o;
  if h.expected_profit <> 97700 then raise exception 'FAIL payment changed profit'; end if;

  -- edit amount: 1500 → 1200, logged in history
  update public.expenses set amount = 1200 where id = e;
  select * into h from public.v_object_summary where id = o;
  if h.expected_profit <> 98000 then raise exception 'FAIL profit after edit %', h.expected_profit; end if;
  select * into h from public.operation_history where record_id = e;
  if h.table_name <> 'expenses' or h.action <> 'update' or (h.old_values->>'amount')::numeric <> 1500
     or (h.new_values->>'amount')::numeric <> 1200 then
    raise exception 'FAIL expense history %', h.old_values;
  end if;

  -- move expense to another object and back to «general»
  update public.expenses set object_id = o2 where id = e;
  select * into h from public.v_object_summary where id = o;
  if h.expenses_total <> 800 then raise exception 'FAIL after move from object %', h.expenses_total; end if;
  select * into h from public.v_object_summary where id = o2;
  if h.expenses_total <> 1200 then raise exception 'FAIL after move to object %', h.expenses_total; end if;
  update public.expenses set object_id = o where id = e;

  -- cancellation: not counted, kept, logged, immutable
  update public.expenses set cancelled_at = now(), cancel_reason = 'дубль' where id = e;
  select * into h from public.v_object_summary where id = o;
  if h.expenses_total <> 800 or h.expected_profit <> 99200 then
    raise exception 'FAIL cancelled expense counted %', h.expenses_total;
  end if;
  select count(*) into n from public.expenses where id = e and cancelled_at is not null;
  if n <> 1 then raise exception 'FAIL cancelled expense not visible'; end if;
  select count(*) into n from public.operation_history where record_id = e and action = 'cancel';
  if n <> 1 then raise exception 'FAIL expense cancel not logged'; end if;
  begin
    update public.expenses set amount = 5 where id = e;
    raise exception 'FAIL cancelled expense editable';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set cancel_reason = 'x' where id = g;
    raise exception 'FAIL cancel_reason without cancel';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set cancelled_at = now(), amount = 1 where id = g;
    raise exception 'FAIL cancel with amount change';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.expenses (date, amount, category_id, cancelled_at) values (public.kyiv_today(), 1, ads, now());
    raise exception 'FAIL insert cancelled';
  exception when insufficient_privilege or check_violation then null; end;

  -- loss: cost above price → negative expected profit
  insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 120000, rent, o);
  select * into h from public.v_object_summary where id = o;
  if h.expected_profit <> -20800 then raise exception 'FAIL loss %', h.expected_profit; end if;

  -- validation: amount, date, required title, hidden category, archived / foreign links
  begin
    insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 0, ads);
    raise exception 'FAIL zero amount';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), -5, ads);
    raise exception 'FAIL negative amount';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id) values (public.kyiv_today() + 1, 10, ads);
    raise exception 'FAIL future date';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id) values (date '2019-12-31', 10, ads);
    raise exception 'FAIL date before 2020';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id) values (null, 10, ads);
    raise exception 'FAIL null date';
  exception when check_violation or not_null_violation then null; end;
  -- tools: title optional by default (20261130183804); the «потрібна назва» flag still works
  insert into public.expenses (date, amount, category_id, title) values (public.kyiv_today(), 10, tools, '');
  update public.expense_categories set requires_title = true where id = tools;
  begin
    insert into public.expenses (date, amount, category_id, title) values (public.kyiv_today(), 10, tools, '   ');
    raise exception 'FAIL required title skipped';
  exception when check_violation then null; end;
  insert into public.expenses (date, amount, category_id, title)
    values (public.kyiv_today(), 350, tools, 'Дюбелі 10×160') returning id into g;
  begin
    update public.expenses set title = '' where id = g;
    raise exception 'FAIL required title cleared';
  exception when check_violation then null; end;

  insert into public.expense_categories (name, sort) values ('Своя категорія', 50) returning id into own_cat;
  insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 100, own_cat) returning id into e;
  update public.expense_categories set is_hidden = true where id = own_cat;
  begin
    insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 10, own_cat);
    raise exception 'FAIL hidden category for new expense';
  exception when foreign_key_violation then null; end;
  begin
    update public.expenses set category_id = own_cat where id = g;
    raise exception 'FAIL change to hidden category';
  exception when foreign_key_violation then null; end;
  -- an old expense in a hidden category stays editable
  update public.expenses set amount = 150 where id = e;

  begin
    insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 10, ads, o_arch);
    raise exception 'FAIL archived object';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 10, ads, b_object);
    raise exception 'FAIL foreign object';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 10, b_category);
    raise exception 'FAIL foreign category';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_id, object_id) values (public.kyiv_today(), 10, ads, gen_random_uuid());
    raise exception 'FAIL missing object';
  exception when foreign_key_violation then null; end;

  -- system columns and delete
  begin
    insert into public.expenses (owner_id, date, amount, category_id)
      values ('00000000-0000-4000-8000-0000000003b2', public.kyiv_today(), 10, ads);
    raise exception 'FAIL owner_id writable';
  exception when insufficient_privilege then null; end;
  begin
    update public.expenses set created_at = now() - interval '1 year' where id = g;
    raise exception 'FAIL created_at writable';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.expenses where id = g;
    raise exception 'FAIL expense delete allowed';
  exception when insufficient_privilege then null; end;

  -- isolation: B's expense is invisible and cannot be changed
  select count(*) into n from public.expenses where id = b_expense;
  if n <> 0 then raise exception 'FAIL foreign expense visible'; end if;
  update public.expenses set amount = 1 where id = b_expense;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL foreign expense updated'; end if;
end $$;

-- ===================== user B: own data untouched =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000003b2","role":"authenticated"}', true);
do $$
declare h record;
begin
  select * into h from public.v_object_summary where id = (select v from t_ids where k = 'b_object');
  if h.expenses_total <> 700 or h.expected_profit <> 49300 then
    raise exception 'FAIL B summary % %', h.expenses_total, h.expected_profit;
  end if;
  if (select count(*) from public.expenses) <> 1 then raise exception 'FAIL B sees foreign expenses'; end if;
end $$;
reset role;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin perform 1 from public.expenses; raise exception 'FAIL anon reads expenses';
  exception when insufficient_privilege then null; end;
  begin insert into public.expenses (date, amount, category_id) values (current_date, 1, gen_random_uuid());
    raise exception 'FAIL anon inserts expense';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- ===================== privilege matrix =====================
do $$
begin
  if has_table_privilege('anon', 'public.expenses', 'select')
     or has_table_privilege('authenticated', 'public.expenses', 'delete')
     or has_column_privilege('authenticated', 'public.expenses', 'owner_id', 'insert')
     or has_column_privilege('authenticated', 'public.expenses', 'owner_id', 'update')
     or has_column_privilege('authenticated', 'public.expenses', 'cancelled_at', 'insert')
     or has_column_privilege('authenticated', 'public.expenses', 'created_at', 'update') then
    raise exception 'FAIL expenses privileges';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.expenses'::regclass) then
    raise exception 'FAIL expenses without RLS';
  end if;
  if not exists (select 1 from pg_class where relname = 'v_object_summary'
                 and 'security_invoker=true' = any (reloptions)) then
    raise exception 'FAIL view lost security_invoker';
  end if;
  if has_function_privilege('authenticated', 'public.trg_expense_guard()', 'execute') then
    raise exception 'FAIL guard callable';
  end if;
end $$;

select 'stage3: all checks passed' as result;

rollback;
