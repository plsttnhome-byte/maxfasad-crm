-- Migration 20261130183804: object without a client, two statuses, optional tools title.
-- An object without a client must keep every finance row (LEFT JOIN), with an empty party.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-000000000ca1', 'authenticated', 'authenticated', 'nocl-a@test.local'),
  ('00000000-0000-4000-8000-000000000cb2', 'authenticated', 'authenticated', 'nocl-b@test.local');

create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

create function pg_temp.eq(label text, got numeric, expected numeric) returns void
language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAIL %: got %, expected %', label, got, expected;
  end if;
end $$;
grant execute on function pg_temp.eq(text, numeric, numeric) to authenticated;

set local role authenticated;

-- ===================== user B: a client A must not use =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000cb2","role":"authenticated"}', true);
do $$
declare c uuid;
begin
  perform public.ensure_starter_data();
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into t_ids values ('b_client', c);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000ca1","role":"authenticated"}', true);
do $$
declare
  o uuid; o2 uuid; c uuid; c_arch uuid; st record; tools uuid; rec record; n int;
begin
  perform public.ensure_starter_data();

  -- starter: «В роботі» + system «Завершено» only
  select count(*) into n from public.object_statuses where not is_hidden;
  perform pg_temp.eq('visible statuses', n, 2);

  -- object without a client: default status «В роботі»
  insert into public.objects (address, name, price) values ('вул. Без клієнта 1', 'вул. Без клієнта 1', 10000)
    returning id into o;
  select s.* into st from public.objects ob join public.object_statuses s on s.id = ob.status_id where ob.id = o;
  if st.name <> 'В роботі' then raise exception 'FAIL default status %', st.name; end if;

  -- summary keeps the object, client fields empty
  select * into rec from public.v_object_summary where id = o;
  if rec.id is null or rec.client_id is not null or rec.client_name is not null then
    raise exception 'FAIL summary of object without client';
  end if;

  -- payment + completion of an object without a client are in finance (party empty)
  insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today(), 4000);
  perform public.complete_object(o);
  perform pg_temp.eq('payment row', (select sum(money_in) from public.v_operations where kind = 'payment' and object_id = o), 4000);
  perform pg_temp.eq('completion row', (select sum(profit) from public.v_operations where kind = 'completion' and object_id = o), 10000);
  if (select party_name from public.v_operations where kind = 'payment' and object_id = o) is not null then
    raise exception 'FAIL party of object without client';
  end if;

  -- a client can be added later and removed again (active object)
  insert into public.clients (name) values ('Клієнт') returning id into c;
  insert into public.objects (address, name) values ('Друга', 'Друга') returning id into o2;
  update public.objects set client_id = c where id = o2;
  update public.objects set client_id = null where id = o2;
  perform pg_temp.eq('client removed', (select count(*) from public.objects where id = o2 and client_id is null), 1);

  -- when set, the client is still checked: archived and someone else's are rejected
  insert into public.clients (name) values ('Архівний') returning id into c_arch;
  update public.clients set archived_at = now() where id = c_arch;
  begin
    insert into public.objects (client_id, address, name) values (c_arch, 'x', 'x');
    raise exception 'FAIL archived client accepted';
  exception when foreign_key_violation then null; end;
  begin
    update public.objects set client_id = (select v from t_ids where k = 'b_client') where id = o2;
    raise exception 'FAIL foreign client accepted';
  exception when foreign_key_violation then null; end;

  -- tools: title optional
  select id into tools from public.expense_categories where name = 'Інструменти та дрібні матеріали';
  insert into public.expenses (date, amount, category_id, title) values (public.kyiv_today(), 120, tools, '');
  perform pg_temp.eq('tools expense without title', (select count(*) from public.expenses where category_id = tools and title = ''), 1);
end $$;
reset role;

-- data part of the migration on an «old» account: ordinary statuses hidden, active objects moved
do $$
declare uid uuid := '00000000-0000-4000-8000-000000000ca1'; w uuid; old_st uuid; o uuid; c uuid;
begin
  select id into w from public.object_statuses where owner_id = uid and name = 'В роботі';
  insert into public.object_statuses (owner_id, name, sort) values (uid, 'Замір', 5) returning id into old_st;
  select id into c from public.clients where owner_id = uid and name = 'Клієнт';
  insert into public.objects (owner_id, client_id, address, name, status_id) values (uid, c, 'Стара', 'Стара', old_st)
    returning id into o;
  -- the same statements as the migration
  update public.objects ob set status_id = w2.id
  from public.object_statuses w2, public.object_statuses s
  where w2.owner_id = ob.owner_id and lower(btrim(w2.name)) = 'в роботі' and not w2.is_completed and not w2.is_hidden
    and s.id = ob.status_id and not s.is_completed and s.id <> w2.id and ob.completed_at is null;
  update public.object_statuses s set is_hidden = true
  where not s.is_completed and not s.is_hidden and lower(btrim(s.name)) <> 'в роботі'
    and exists (select 1 from public.object_statuses w3 where w3.owner_id = s.owner_id
                and lower(btrim(w3.name)) = 'в роботі' and not w3.is_completed and not w3.is_hidden);
  if (select status_id from public.objects where id = o) <> w then raise exception 'FAIL active object not moved'; end if;
  if not (select is_hidden from public.object_statuses where id = old_st) then raise exception 'FAIL old status visible'; end if;
  -- completed objects keep «Завершено»
  if exists (select 1 from public.objects ob join public.object_statuses s on s.id = ob.status_id
             where ob.owner_id = uid and ob.completed_at is not null and not s.is_completed) then
    raise exception 'FAIL completed object status changed';
  end if;
end $$;

-- ===================== structure =====================
do $$
begin
  if (select attnotnull from pg_attribute where attrelid = 'public.objects'::regclass and attname = 'client_id') then
    raise exception 'FAIL client_id still not null';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.objects'::regclass and contype = 'f'
                 and confrelid = 'public.clients'::regclass) then
    raise exception 'FAIL client foreign key dropped';
  end if;
end $$;

select 'optional_client_statuses: all checks passed' as result;

rollback;
