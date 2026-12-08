-- Expense categories: an unused category can be deleted; a used one (expenses, cancelled too;
-- estimate lines; expense history) only hidden. Checked in the database, not only in the UI.
-- One transaction, always rolled back. Failures abort with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values ('00000000-0000-4000-8000-00000000cd01','authenticated','authenticated','cat-a@test.local'), ('00000000-0000-4000-8000-00000000cd02','authenticated','authenticated','cat-b@test.local');
create temporary table t_ids (k text primary key, v uuid) on commit drop; grant select, insert on t_ids to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000cd02","role":"authenticated"}', true);
do $$ declare c uuid; begin perform public.ensure_starter_data(); insert into public.expense_categories (name, sort) values ('Чужа', 99) returning id into c; insert into t_ids values ('b_cat', c); end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000cd01","role":"authenticated"}', true);
do $$
declare unused uuid; used uuid; hist uuid; est uuid; canc uuid; other uuid; n int; cl uuid; o uuid; e uuid;
begin
  perform public.ensure_starter_data();
  insert into public.expense_categories (name, sort) values ('Нова невикористана', 90) returning id into unused;
  insert into public.expense_categories (name, sort) values ('Використана', 91) returning id into used;
  insert into public.expense_categories (name, sort) values ('Лише в історії', 92) returning id into hist;
  insert into public.expense_categories (name, sort) values ('Лише в кошторисі', 93) returning id into est;
  insert into public.expense_categories (name, sort) values ('Лише в скасованій витраті', 94) returning id into canc;
  select id into other from public.expense_categories where name = 'Реклама';
  insert into public.clients (name) values ('Клієнт') returning id into cl;
  insert into public.objects (client_id, address, name) values (cl, 'А', 'А') returning id into o;
  insert into public.estimate_lines (object_id, section, category_id, amount) values (o, 'expense', est, 100);
  insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 10, canc) returning id into e;
  update public.expenses set cancelled_at = now(), cancel_reason = 'тест' where id = e;
  insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 10, used);
  insert into public.expenses (date, amount, category_id) values (public.kyiv_today(), 10, hist) returning id into e;
  update public.expenses set category_id = other where id = e; -- тепер hist лише в історії
  -- 1) невикористану — можна
  delete from public.expense_categories where id = unused;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FAIL unused not deleted'; end if;
  -- 2) використану — ні
  begin delete from public.expense_categories where id = used; raise exception 'FAIL used deleted'; exception when foreign_key_violation then null; end;
  -- 3) лише в історії — ні
  begin delete from public.expense_categories where id = hist; raise exception 'FAIL history-only deleted'; exception when foreign_key_violation then null; end;
  -- 3a) лише в кошторисі — ні; 3b) лише в скасованій витраті — ні
  begin delete from public.expense_categories where id = est; raise exception 'FAIL estimate-only deleted'; exception when foreign_key_violation then null; end;
  begin delete from public.expense_categories where id = canc; raise exception 'FAIL cancelled-only deleted'; exception when foreign_key_violation then null; end;
  -- 4) чужу — не видно й не видалити (RLS)
  delete from public.expense_categories where id = (select v from t_ids where k = 'b_cat');
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL foreign deleted'; end if;
  -- 5) стартові дані не створюються повторно після видалення
  perform public.ensure_starter_data();
  if (select count(*) from public.expense_categories where name = 'Нова невикористана') <> 0 then raise exception 'FAIL recreated'; end if;
end $$;
reset role;
do $$ begin
  if has_table_privilege('anon','public.expense_categories','delete') then raise exception 'FAIL anon delete'; end if;
  if (select count(*) from public.expense_categories where name = 'Чужа') <> 1 then raise exception 'FAIL foreign gone'; end if;
end $$;
select 'category delete: all checks passed' as result;

rollback;
