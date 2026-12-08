-- Stage 2 database checks: clients, objects, payments, history, photos, Storage.
-- One transaction, always rolled back. Every failed check aborts with "FAIL …".

begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'stage2-a@test.local'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated', 'stage2-b@test.local');

-- shared ids between blocks
create temporary table t_ids (k text primary key, v uuid) on commit drop;
grant select, insert on t_ids to authenticated;

-- ===================== user B: own data to attack later =====================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);

do $$
declare c uuid; o uuid;
begin
  perform public.ensure_starter_data();
  insert into public.clients (name) values ('Клієнт Б') returning id into c;
  insert into public.objects (client_id, address, name) values (c, 'вул. Б, 1', 'вул. Б, 1') returning id into o;
  insert into t_ids values ('b_client', c), ('b_object', o);
end $$;

-- ===================== user A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

do $$
declare
  c uuid; c_arch uuid; o uuid; o2 uuid; p uuid; st uuid; first_st text; n int; h record;
  b_client uuid := (select v from t_ids where k = 'b_client');
  b_object uuid := (select v from t_ids where k = 'b_object');
begin
  perform public.ensure_starter_data();

  -- clients
  insert into public.clients (name, phone) values ('Петро Коваль', '+380671234567') returning id into c;
  begin
    insert into public.clients (name) values ('   ');
    raise exception 'FAIL empty client name allowed';
  exception when check_violation then null; end;
  begin
    insert into public.clients (owner_id, name) values ('00000000-0000-4000-8000-0000000000b2', 'x');
    raise exception 'FAIL client owner_id writable';
  exception when insufficient_privilege then null; end;
  begin
    update public.clients set created_at = now() - interval '1 year' where id = c;
    raise exception 'FAIL client created_at writable';
  exception when insufficient_privilege then null; end;
  insert into public.clients (name) values ('Архівний') returning id into c_arch;
  update public.clients set archived_at = now() where id = c_arch;

  -- objects: default status, links, completion fields
  insert into public.objects (client_id, address, name) values (c, 'вул. Шевченка 12', 'вул. Шевченка 12')
    returning id, status_id into o, st;
  select s.name into first_st from public.object_statuses s where s.id = st;
  if first_st is distinct from 'В роботі' then raise exception 'FAIL default status: %', first_st; end if;

  begin
    insert into public.objects (client_id, address, name) values (c_arch, 'a', 'a');
    raise exception 'FAIL object with archived client allowed';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.objects (client_id, address, name) values (b_client, 'a', 'a');
    raise exception 'FAIL object with foreign client allowed';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.objects (client_id, address, name) values (c, '', 'x');
    raise exception 'FAIL empty object address allowed';
  exception when check_violation then null; end;
  begin
    update public.objects set status_id = (select id from public.object_statuses where is_completed) where id = o;
    raise exception 'FAIL completed status set directly';
  exception when insufficient_privilege then null; end;
  insert into public.object_statuses (name, sort) values ('Замір', 5);
  update public.object_statuses set is_hidden = true where name = 'Замір';
  begin
    update public.objects set status_id = (select id from public.object_statuses where name = 'Замір') where id = o;
    raise exception 'FAIL hidden status allowed';
  exception when foreign_key_violation then null; end;
  begin
    update public.objects set completed_at = now() where id = o;
    raise exception 'FAIL completed_at writable';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set final_profit = 1 where id = o;
    raise exception 'FAIL final_profit writable';
  exception when insufficient_privilege then null; end;
  update public.objects set price = 100000, work_notes = 'Утеплення 100 мм' where id = o;

  -- payments: amount, dates, links
  insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today(), 30000)
    returning id into p;
  insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today() - 3, 40000);
  begin
    insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today(), 0);
    raise exception 'FAIL zero payment allowed';
  exception when check_violation then null; end;
  begin
    insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today() + 1, 10);
    raise exception 'FAIL future date allowed';
  exception when check_violation then null; end;
  begin
    insert into public.client_payments (object_id, date, amount) values (o, date '2019-12-31', 10);
    raise exception 'FAIL date before 2020 allowed';
  exception when check_violation then null; end;
  begin
    insert into public.client_payments (object_id, date, amount) values (b_object, public.kyiv_today(), 10);
    raise exception 'FAIL payment to foreign object allowed';
  exception when foreign_key_violation then null; end;

  -- summary view: 100 000 − 30 000 − 40 000 → 30 000
  select paid, left_to_pay into h from public.v_object_summary where id = o;
  if h.paid <> 70000 or h.left_to_pay <> 30000 then
    raise exception 'FAIL summary paid=% left=%', h.paid, h.left_to_pay;
  end if;

  -- history: real change logged, no-op not logged
  update public.client_payments set amount = 35000, comment = 'аванс' where id = p;
  update public.client_payments set amount = 35000 where id = p;
  select count(*) into n from public.operation_history where record_id = p;
  if n <> 1 then raise exception 'FAIL history rows after edit: %', n; end if;
  select * into h from public.operation_history where record_id = p;
  if h.action <> 'update' or h.source <> 'user' or (h.old_values->>'amount')::numeric <> 30000
     or (h.new_values->>'amount')::numeric <> 35000 or h.table_name <> 'client_payments' then
    raise exception 'FAIL history content: % % % %', h.action, h.source, h.old_values->>'amount', h.new_values->>'amount';
  end if;

  -- cancellation rules
  begin
    update public.client_payments set cancel_reason = 'x' where id = p;
    raise exception 'FAIL cancel_reason without cancel allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.client_payments set cancelled_at = now(), amount = 1 where id = p;
    raise exception 'FAIL cancel with amount change allowed';
  exception when insufficient_privilege then null; end;
  update public.client_payments
    set cancelled_at = timestamptz '2000-01-01', cancel_reason = 'помилка' where id = p;
  select * into h from public.client_payments where id = p;
  if h.cancelled_at < now() - interval '1 minute' then
    raise exception 'FAIL cancelled_at not set by server: %', h.cancelled_at;
  end if;
  select count(*) into n from public.operation_history where record_id = p and action = 'cancel';
  if n <> 1 then raise exception 'FAIL cancel not logged'; end if;
  begin
    update public.client_payments set comment = 'після скасування' where id = p;
    raise exception 'FAIL cancelled payment editable';
  exception when insufficient_privilege then null; end;
  begin
    update public.client_payments set cancelled_at = null where id = p;
    raise exception 'FAIL un-cancel allowed';
  exception when insufficient_privilege then null; end;

  -- cancelled payment no longer counts: 100 000 − 40 000 → 60 000
  select paid, left_to_pay into h from public.v_object_summary where id = o;
  if h.paid <> 40000 or h.left_to_pay <> 60000 then
    raise exception 'FAIL summary after cancel paid=% left=%', h.paid, h.left_to_pay;
  end if;

  -- delete is impossible everywhere except photos
  begin delete from public.client_payments where id = p; raise exception 'FAIL payment delete';
  exception when insufficient_privilege then null; end;
  begin delete from public.objects where id = o; raise exception 'FAIL object delete';
  exception when insufficient_privilege then null; end;
  begin delete from public.clients where id = c; raise exception 'FAIL client delete';
  exception when insufficient_privilege then null; end;
  begin delete from public.operation_history; raise exception 'FAIL history delete';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.operation_history (owner_id, table_name, record_id, action, old_values, new_values)
      values ('00000000-0000-4000-8000-0000000000a1', 'x', p, 'update', '{}', '{}');
    raise exception 'FAIL history insert by user';
  exception when insufficient_privilege then null; end;

  -- archived object: no new payments
  insert into public.objects (client_id, address, name) values (c, 'вул. Архівна 1', 'вул. Архівна 1')
    returning id into o2;
  update public.objects set archived_at = now() where id = o2;
  begin
    insert into public.client_payments (object_id, date, amount) values (o2, public.kyiv_today(), 10);
    raise exception 'FAIL payment to archived object allowed';
  exception when foreign_key_violation then null; end;

  -- photos
  begin
    insert into public.object_photos (object_id, stage, storage_path)
      values (o, 'before', '00000000-0000-4000-8000-0000000000b2/' || o || '/x.jpg');
    raise exception 'FAIL photo path of another owner allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.object_photos (object_id, stage, storage_path)
      values (o, 'before', '00000000-0000-4000-8000-0000000000a1/' || o2 || '/x.jpg');
    raise exception 'FAIL photo path of another object allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.object_photos (object_id, stage, storage_path)
      values (b_object, 'before', '00000000-0000-4000-8000-0000000000a1/' || b_object || '/x.jpg');
    raise exception 'FAIL photo on foreign object allowed';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.object_photos (object_id, stage, storage_path)
      values (o, 'later', '00000000-0000-4000-8000-0000000000a1/' || o || '/x.jpg');
    raise exception 'FAIL unknown photo stage allowed';
  exception when check_violation then null; end;
  insert into public.object_photos (object_id, stage, storage_path, caption)
    values (o, 'before', '00000000-0000-4000-8000-0000000000a1/' || o || '/p1.jpg', 'фасад до');
  update public.object_photos set stage = 'during', caption = 'фасад' where object_id = o;
  begin
    update public.object_photos set storage_path = '00000000-0000-4000-8000-0000000000a1/' || o || '/p2.jpg' where object_id = o;
    raise exception 'FAIL photo path changeable';
  exception when insufficient_privilege then null; end;
  begin
    update public.object_photos set object_id = o2 where object_id = o;
    raise exception 'FAIL photo object changeable';
  exception when insufficient_privilege then null; end;
  delete from public.object_photos where object_id = o;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL photo delete: %', n; end if;

  -- Storage policies (rows in storage.objects stand for files)
  insert into storage.objects (bucket_id, name) values ('object-photos', '00000000-0000-4000-8000-0000000000a1/' || o || '/file.jpg');
  begin
    insert into storage.objects (bucket_id, name) values ('object-photos', '00000000-0000-4000-8000-0000000000b2/' || b_object || '/x.jpg');
    raise exception 'FAIL upload into foreign folder';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects (bucket_id, name) values ('object-photos', '00000000-0000-4000-8000-0000000000a1/' || b_object || '/x.jpg');
    raise exception 'FAIL upload for foreign object';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects (bucket_id, name) values ('object-photos', '00000000-0000-4000-8000-0000000000a1/' || gen_random_uuid() || '/x.jpg');
    raise exception 'FAIL upload for non-existing object';
  exception when insufficient_privilege then null; end;
  select count(*) into n from storage.objects where bucket_id = 'object-photos';
  if n <> 1 then raise exception 'FAIL storage visible files: %', n; end if;

  -- own file can be deleted (Supabase may forbid direct SQL deletes: then only the policy is checked)
  insert into storage.objects (bucket_id, name) values ('object-photos', '00000000-0000-4000-8000-0000000000a1/' || o || '/to-delete.jpg');
  begin
    delete from storage.objects where name like '%/to-delete.jpg';
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'FAIL own file delete: %', n; end if;
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    if sqlerrm not ilike '%direct deletion%' then raise; end if;
    insert into t_ids values ('storage_direct_delete_blocked', gen_random_uuid());
  end;

  -- a file of the second object stays for user B's delete attempt
  insert into storage.objects (bucket_id, name) values ('object-photos', '00000000-0000-4000-8000-0000000000a1/' || o || '/keep.jpg');

  insert into t_ids values ('a_object', o), ('a_payment', p), ('a_object_open', o2);
end $$;

-- ===================== user B cannot see or change A =====================
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);

do $$
declare n int; a_object uuid := (select v from t_ids where k = 'a_object');
begin
  select count(*) into n from public.clients where name = 'Петро Коваль';
  if n <> 0 then raise exception 'FAIL foreign clients visible'; end if;
  select count(*) into n from public.objects where id = a_object;
  if n <> 0 then raise exception 'FAIL foreign objects visible'; end if;
  select count(*) into n from public.v_object_summary where id = a_object;
  if n <> 0 then raise exception 'FAIL foreign summary visible'; end if;
  select count(*) into n from public.client_payments;
  if n <> 0 then raise exception 'FAIL foreign payments visible'; end if;
  select count(*) into n from public.operation_history;
  if n <> 0 then raise exception 'FAIL foreign history visible'; end if;
  select count(*) into n from storage.objects where bucket_id = 'object-photos';
  if n <> 0 then raise exception 'FAIL foreign files visible'; end if;
  -- Supabase rejects any SQL DELETE on storage tables (protect_delete) before rows are checked.
  -- Either outcome is fine here as long as nothing of user A is removed (checked below as postgres).
  begin
    delete from storage.objects where bucket_id = 'object-photos';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FAIL foreign files deletable: %', n; end if;
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    if sqlerrm not ilike '%direct deletion%' then raise; end if;
  end;
  update public.objects set price = 1 where id = a_object;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL foreign object updatable'; end if;
  begin
    insert into public.client_payments (object_id, date, amount) values (a_object, public.kyiv_today(), 10);
    raise exception 'FAIL payment to foreign object';
  exception when foreign_key_violation then null; end;
end $$;

-- ===================== completed object (simulates complete_object, stage 6) =====================
reset role;
do $$
declare n int;
begin
  select count(*) into n from storage.objects where name like '%/keep.jpg';
  if n <> 1 then raise exception 'FAIL user B removed a foreign file'; end if;
  -- delete policy: only the owner's folder
  if not exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'object photos: owner delete' and cmd = 'DELETE'
      and qual like '%foldername(name)%' and qual like '%auth.uid()%'
  ) then
    raise exception 'FAIL delete policy missing or changed';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
             and policyname like 'object photos:%' and cmd = 'UPDATE') then
    raise exception 'FAIL update policy exists';
  end if;
end $$;
update public.objects
  set status_id = (select s.id from public.object_statuses s
                   where s.owner_id = '00000000-0000-4000-8000-0000000000a1' and s.is_completed),
      completed_at = now(), final_price = 100000, final_materials_cost = 0,
      final_expenses_cost = 0, final_profit = 100000
  where id = (select v from t_ids where k = 'a_object');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

do $$
declare o uuid := (select v from t_ids where k = 'a_object');
begin
  begin
    update public.objects set price = 1 where id = o;
    raise exception 'FAIL price of completed object changeable';
  exception when insufficient_privilege then null; end;
  begin
    update public.objects set status_id = (select id from public.object_statuses where name = 'В роботі') where id = o;
    raise exception 'FAIL status of completed object changeable';
  exception when insufficient_privilege then null; end;
  update public.objects set address = 'вул. Шевченка 12А', work_notes = 'після завершення' where id = o;
  insert into public.client_payments (object_id, date, amount) values (o, public.kyiv_today(), 60000);
  update public.objects set archived_at = now() where id = o;
end $$;

-- completion fields, checked as the database owner (bypasses column privileges on purpose)
reset role;
do $$
begin
  -- not completed object: completed_at alone (without final_*) is rejected by the table constraint
  begin
    update public.objects set completed_at = now() where id = (select v from t_ids where k = 'a_object_open');
    raise exception 'FAIL partial completion allowed';
  exception when check_violation then null; end;
  -- completed object: removing completed_at is rejected by the guard trigger
  begin
    update public.objects set completed_at = null where id = (select v from t_ids where k = 'a_object');
    raise exception 'FAIL completion removable';
  exception when insufficient_privilege then null; end;
end $$;

-- ===================== anonymous visitor =====================
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

do $$
begin
  begin perform 1 from public.clients; raise exception 'FAIL anon reads clients';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.objects; raise exception 'FAIL anon reads objects';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.client_payments; raise exception 'FAIL anon reads payments';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.object_photos; raise exception 'FAIL anon reads photos';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.operation_history; raise exception 'FAIL anon reads history';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.v_object_summary; raise exception 'FAIL anon reads summary';
  exception when insufficient_privilege then null; end;
  begin perform public.list_orphan_photo_files(); raise exception 'FAIL anon lists files';
  exception when insufficient_privilege then null; end;
  begin perform public.kyiv_today(); raise exception 'FAIL anon calls helper';
  exception when insufficient_privilege then null; end;
end $$;

-- ===================== bucket settings and orphan cleanup =====================
reset role;
do $$
declare b record; n int; a uuid := '00000000-0000-4000-8000-0000000000a1';
begin
  select * into b from storage.buckets where id = 'object-photos';
  if b.public or b.file_size_limit <> 5242880
     or b.allowed_mime_types::text[] <> array['image/jpeg', 'image/webp'] then
    raise exception 'FAIL bucket settings: public=% limit=% types=%', b.public, b.file_size_limit, b.allowed_mime_types;
  end if;
  -- an old file without a record must be listed for cleanup, a fresh one must not
  insert into storage.objects (bucket_id, name, created_at)
    values ('object-photos', a || '/' || (select v from t_ids where k = 'a_object') || '/old.jpg', now() - interval '2 days');
end $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
declare files text[];
begin
  select array_agg(f) into files from public.list_orphan_photo_files() f;
  if files is null or array_length(files, 1) <> 1 or files[1] not like '%/old.jpg' then
    raise exception 'FAIL orphan list: %', files;
  end if;
end $$;

-- ===================== privilege matrix =====================
reset role;
do $$
declare t text;
begin
  foreach t in array array['clients', 'objects', 'client_payments', 'object_photos', 'operation_history'] loop
    if has_table_privilege('anon', 'public.' || t, 'select') then
      raise exception 'FAIL anon has select on %', t;
    end if;
    if t <> 'object_photos' and has_table_privilege('authenticated', 'public.' || t, 'delete') then
      raise exception 'FAIL authenticated has delete on %', t;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.objects', 'completed_at', 'update')
     or has_column_privilege('authenticated', 'public.objects', 'final_profit', 'update')
     or has_column_privilege('authenticated', 'public.objects', 'owner_id', 'update')
     or has_column_privilege('authenticated', 'public.client_payments', 'owner_id', 'update')
     or has_table_privilege('authenticated', 'public.operation_history', 'insert') then
    raise exception 'FAIL protected columns writable';
  end if;
  if not exists (select 1 from pg_class where relname = 'v_object_summary'
                 and 'security_invoker=true' = any (reloptions)) then
    raise exception 'FAIL view without security_invoker';
  end if;
end $$;

select 'stage2: all checks passed' as result,
  exists (select 1 from t_ids where k = 'storage_direct_delete_blocked') as storage_sql_delete_blocked;

rollback;
