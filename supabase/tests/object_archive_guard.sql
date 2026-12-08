-- Archive of a not completed object (migration 20261208045119, finding З-4).
-- The first archiving of a NOT completed object is refused while it has an active payment, expense or
-- usage. Completed, empty and «everything cancelled» objects are archived; restoring and other changes
-- of an archived object are not affected. One transaction, always rolled back. A failed check: "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000004a1', 'authenticated', 'authenticated', 'archive-a@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

-- archive one object; returns '' when it worked, else the error text
create function pg_temp.try_archive(p_object uuid, p_on boolean) returns text
language plpgsql as $$
begin
  update public.objects set archived_at = case when p_on then now() end where id = p_object;
  if not found then
    return 'not found';
  end if;
  return '';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
grant execute on function pg_temp.try_archive(uuid, boolean) to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000004a1","role":"authenticated"}', true);

do $$
declare
  today date := (now() at time zone 'Europe/Kyiv')::date;
  u uuid; cat uuid; item uuid; c uuid;
  o_pay uuid; o_exp uuid; o_use uuid; o_empty uuid; o_done uuid; o_cancel uuid; o_legacy uuid;
  p uuid; e uuid; us uuid;
  res text;
begin
  perform public.ensure_starter_data();
  select id into u from public.units where not is_hidden order by sort, name limit 1;
  select id into cat from public.expense_categories where not is_hidden and not requires_title order by sort, name limit 1;
  insert into public.clients (name) values ('Клієнт архіву') returning id into c;
  insert into public.items (name, unit_id) values ('Товар архіву', u) returning id into item;
  perform public.save_purchase(null, today, item, 100, 10, '');

  insert into public.objects (client_id, address, name, price) values (c, 'Оплата', 'Оплата', 1000) returning id into o_pay;
  insert into public.objects (client_id, address, name, price) values (c, 'Витрата', 'Витрата', 1000) returning id into o_exp;
  insert into public.objects (client_id, address, name, price) values (c, 'Матеріал', 'Матеріал', 1000) returning id into o_use;
  insert into public.objects (client_id, address, name, price) values (c, 'Порожній', 'Порожній', null) returning id into o_empty;
  insert into public.objects (client_id, address, name, price) values (c, 'Завершений', 'Завершений', 1000) returning id into o_done;
  insert into public.objects (client_id, address, name, price) values (c, 'Скасовані', 'Скасовані', 1000) returning id into o_cancel;
  insert into public.objects (client_id, address, name, price) values (c, 'Старий архів', 'Старий архів', 1000) returning id into o_legacy;

  insert into public.client_payments (object_id, date, amount) values (o_pay, today, 500);
  insert into public.expenses (object_id, category_id, date, amount) values (o_exp, cat, today, 300);
  perform public.save_usage(null, today, o_use, item, 5, '');

  -- completed object with an active payment, expense and usage
  insert into public.client_payments (object_id, date, amount) values (o_done, today, 1000);
  insert into public.expenses (object_id, category_id, date, amount) values (o_done, cat, today, 200);
  perform public.save_usage(null, today, o_done, item, 3, '');
  perform public.complete_object(o_done);

  -- every record cancelled
  insert into public.client_payments (object_id, date, amount) values (o_cancel, today, 400) returning id into p;
  insert into public.expenses (object_id, category_id, date, amount) values (o_cancel, cat, today, 100) returning id into e;
  us := public.save_usage(null, today, o_cancel, item, 2, '');
  update public.client_payments set cancelled_at = now(), cancel_reason = 'тест' where id = p;
  update public.expenses set cancelled_at = now(), cancel_reason = 'тест' where id = e;
  perform public.cancel_usage(us, 'тест');

  -- an object with an active payment that was archived BEFORE this rule (set up below as the db owner)
  insert into public.client_payments (object_id, date, amount) values (o_legacy, today, 700);

  insert into t_ids values ('pay', o_pay), ('exp', o_exp), ('use', o_use), ('empty', o_empty),
    ('done', o_done), ('cancel', o_cancel), ('legacy', o_legacy);

  -- 1–3: not completed with an active payment / expense / usage → refused with the explaining text
  res := pg_temp.try_archive(o_pay, true);
  if res not like '23514 Об''єкт не завершено, а в ньому вже є оплати, витрати чи матеріали.%завершіть об''єкт з фактичною ціною (можна 0) або скасуйте помилкові записи%' then
    raise exception 'FAIL payment: archive must be refused with the message, got «%»', res;
  end if;
  res := pg_temp.try_archive(o_exp, true);
  if res not like '23514 Об''єкт не завершено%' then
    raise exception 'FAIL expense: archive must be refused, got «%»', res;
  end if;
  res := pg_temp.try_archive(o_use, true);
  if res not like '23514 Об''єкт не завершено%' then
    raise exception 'FAIL usage: archive must be refused, got «%»', res;
  end if;
  if exists (select 1 from public.objects where id in (o_pay, o_exp, o_use) and archived_at is not null) then
    raise exception 'FAIL a refused object is archived anyway';
  end if;

  -- 4: empty not completed → archived
  res := pg_temp.try_archive(o_empty, true);
  if res <> '' then raise exception 'FAIL empty: archive must work, got «%»', res; end if;
  -- 5: completed (with active records) → archived
  res := pg_temp.try_archive(o_done, true);
  if res <> '' then raise exception 'FAIL completed: archive must work, got «%»', res; end if;
  -- 6: all records cancelled → archived
  res := pg_temp.try_archive(o_cancel, true);
  if res <> '' then raise exception 'FAIL all cancelled: archive must work, got «%»', res; end if;

  -- 7a: restore from the archive and archive again (empty object) — not blocked
  res := pg_temp.try_archive(o_empty, false);
  if res <> '' then raise exception 'FAIL restore empty: got «%»', res; end if;
  res := pg_temp.try_archive(o_empty, true);
  if res <> '' then raise exception 'FAIL archive empty again: got «%»', res; end if;
  -- 7b: other changes of an archived completed object — not blocked
  update public.objects set work_notes = 'нотатка в архіві' where id = o_done;
  -- 7c: after completing, a refused object can be archived
  update public.objects set price = 0 where id = o_pay;
  perform public.complete_object(o_pay);
  res := pg_temp.try_archive(o_pay, true);
  if res <> '' then raise exception 'FAIL completed at price 0: archive must work, got «%»', res; end if;
end $$;

-- 7d: an object archived before this rule while it has an active payment (the guard is bypassed only
-- for this setup, as the database owner, inside the rolled-back transaction)
reset role;
alter table public.objects disable trigger objects_guard;
update public.objects set archived_at = now() where id = (select v from t_ids where k = 'legacy');
alter table public.objects enable trigger objects_guard;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000004a1","role":"authenticated"}', true);
do $$
declare
  o uuid := (select v from t_ids where k = 'legacy');
  res text;
begin
  -- other changes of the archived object are not blocked by the new check
  update public.objects set work_notes = 'змінено в архіві', facade_area_m2 = 120 where id = o;
  if not exists (select 1 from public.objects where id = o and work_notes = 'змінено в архіві') then
    raise exception 'FAIL legacy: change of an archived object was not saved';
  end if;
  -- restoring from the archive is not blocked
  res := pg_temp.try_archive(o, false);
  if res <> '' then raise exception 'FAIL legacy restore: got «%»', res; end if;
  -- but archiving it again (NULL → date) is checked like any other object
  res := pg_temp.try_archive(o, true);
  if res not like '23514 Об''єкт не завершено%' then
    raise exception 'FAIL legacy re-archive must be refused, got «%»', res;
  end if;
end $$;

select 'object_archive_guard: all checks passed' as result;

rollback;
