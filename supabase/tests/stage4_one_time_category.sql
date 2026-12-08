-- One-time expense category: the name lives only in the expense, never in expense_categories.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000005a1', 'authenticated', 'authenticated', 'once-a@test.local'),
  ('00000000-0000-4000-8000-0000000005b2', 'authenticated', 'authenticated', 'once-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

-- ===================== user A =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000005a1","role":"authenticated"}', true);

do $$
declare
  c uuid; o uuid; e uuid; g uuid; rent uuid; tools uuid; hidden_cat uuid; cats int; n int; h record; s record;
begin
  perform public.ensure_starter_data();
  select id into rent from public.expense_categories where name = 'Оренда';
  select id into tools from public.expense_categories where name = 'Інструменти та дрібні матеріали';
  select count(*) into cats from public.expense_categories;

  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (client_id, address, name, price) values (c, 'вул. Разова 1', 'вул. Разова 1', 100000)
    returning id into o;

  -- one-time expense on an object: name trimmed, no category created, counted in the object cost
  insert into public.expenses (date, amount, category_name, object_id)
    values (public.kyiv_today(), 1500, '  Обід бригади  ', o) returning id into e;
  insert into t_ids values ('a_expense', e);
  select * into h from public.expenses where id = e;
  if h.category_id is not null or h.category_name <> 'Обід бригади' then
    raise exception 'FAIL one-time stored as % / «%»', h.category_id, h.category_name;
  end if;
  select count(*) into n from public.expense_categories;
  if n <> cats then raise exception 'FAIL category created: % → %', cats, n; end if;
  select * into s from public.v_object_summary where id = o;
  if s.expenses_total <> 1500 or s.cost_total <> 1500 or s.expected_profit <> 98500 then
    raise exception 'FAIL one-time not in object cost % %', s.cost_total, s.expected_profit;
  end if;

  -- one-time general expense (no object): object unchanged
  insert into public.expenses (date, amount, category_name) values (public.kyiv_today(), 700, 'Штраф')
    returning id into g;
  select * into s from public.v_object_summary where id = o;
  if s.expected_profit <> 98500 then raise exception 'FAIL general one-time changed object'; end if;

  -- exactly one kind of category
  begin
    insert into public.expenses (date, amount, category_id, category_name) values (public.kyiv_today(), 10, rent, 'Х');
    raise exception 'FAIL both kinds allowed';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount) values (public.kyiv_today(), 10);
    raise exception 'FAIL no category allowed';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_name) values (public.kyiv_today(), 10, '   ');
    raise exception 'FAIL blank one-time name allowed';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_name) values (public.kyiv_today(), 10, repeat('я', 61));
    raise exception 'FAIL name > 60 allowed';
  exception when check_violation then null; end;
  begin
    update public.expenses set category_id = rent where id = e;  -- name still set → two kinds
    raise exception 'FAIL switch without clearing name';
  exception when check_violation then null; end;

  -- old checks still apply to the rest of a one-time expense
  begin
    insert into public.expenses (date, amount, category_name) values (public.kyiv_today() + 1, 10, 'Майбутнє');
    raise exception 'FAIL future date';
  exception when check_violation then null; end;
  begin
    insert into public.expenses (date, amount, category_name) values (public.kyiv_today(), 0, 'Нуль');
    raise exception 'FAIL zero amount';
  exception when check_violation then null; end;
  -- «what exactly was bought» belongs to permanent categories only
  insert into public.expenses (date, amount, category_name) values (public.kyiv_today(), 50, 'Дрібниці');

  -- rename one-time → history keeps the old name
  update public.expenses set category_name = 'Обід бригади (п''ятниця)' where id = e;
  select * into h from public.operation_history where record_id = e order by changed_at desc limit 1;
  if h.old_values->>'category_name' <> 'Обід бригади' or h.new_values->>'category_name' <> 'Обід бригади (п''ятниця)' then
    raise exception 'FAIL rename history %', h.new_values;
  end if;

  -- one-time → permanent: both fields change together; history keeps the old name
  update public.expenses set category_id = rent, category_name = '' where id = e;
  select count(*) into n from public.operation_history
    where record_id = e and old_values->>'category_name' = 'Обід бригади (п''ятниця)'
      and new_values->>'category_name' = '' and new_values->>'category_id' = rent::text
      and old_values->'category_id' = 'null'::jsonb;
  if n <> 1 then raise exception 'FAIL one-time → permanent history'; end if;

  -- permanent → one-time: history keeps the old category_id
  update public.expenses set category_id = null, category_name = 'Разове повернення' where id = e;
  select count(*) into n from public.operation_history
    where record_id = e and old_values->>'category_id' = rent::text and new_values->'category_id' = 'null'::jsonb
      and new_values->>'category_name' = 'Разове повернення';
  if n <> 1 then raise exception 'FAIL permanent → one-time history'; end if;

  -- switching to a permanent category still checks it (hidden, requires_title)
  insert into public.expense_categories (name, sort) values ('Схована', 90) returning id into hidden_cat;
  update public.expense_categories set is_hidden = true where id = hidden_cat;
  begin
    update public.expenses set category_id = hidden_cat, category_name = '' where id = e;
    raise exception 'FAIL switch to hidden category';
  exception when foreign_key_violation then null; end;
  update public.expense_categories set requires_title = true where id = tools;
  begin
    update public.expenses set category_id = tools, category_name = '' where id = e;
    raise exception 'FAIL requires_title skipped on switch';
  exception when check_violation then null; end;

  -- cancel: name stays, record immutable
  update public.expenses set cancelled_at = now(), cancel_reason = 'дубль' where id = g;
  select * into h from public.expenses where id = g;
  if h.category_name <> 'Штраф' or h.cancelled_at is null then raise exception 'FAIL cancelled one-time'; end if;
  begin
    update public.expenses set category_name = 'Інше' where id = g;
    raise exception 'FAIL cancelled one-time editable';
  exception when insufficient_privilege then null; end;

  -- amount change of a one-time expense updates the object as before
  update public.expenses set amount = 1200 where id = e;
  select * into s from public.v_object_summary where id = o;
  if s.expected_profit <> 98800 then raise exception 'FAIL one-time amount change %', s.expected_profit; end if;

  -- total categories unchanged except the one we created on purpose
  select count(*) into n from public.expense_categories;
  if n <> cats + 1 then raise exception 'FAIL categories count %', n; end if;
end $$;

-- ===================== user B: sees no foreign one-time names =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000005b2","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from public.expenses where category_id is null;
  if n <> 0 then raise exception 'FAIL B sees foreign one-time names: %', n; end if;
  update public.expenses set category_name = 'Чуже' where id = (select v from t_ids where k = 'a_expense');
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B changed a foreign expense'; end if;
end $$;
reset role;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  begin insert into public.expenses (date, amount, category_name) values (current_date, 1, 'x');
    raise exception 'FAIL anon inserts one-time expense';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$
begin
  if not has_column_privilege('authenticated', 'public.expenses', 'category_name', 'insert')
     or not has_column_privilege('authenticated', 'public.expenses', 'category_name', 'update')
     or has_column_privilege('anon', 'public.expenses', 'category_name', 'insert')
     or has_table_privilege('authenticated', 'public.expenses', 'delete') then
    raise exception 'FAIL category_name privileges';
  end if;
end $$;

select 'one-time category: all checks passed' as result;

rollback;
