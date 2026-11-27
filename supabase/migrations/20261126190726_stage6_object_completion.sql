-- Stage 6: completing an object, the completed-object lock, corrections after completion.
-- docs/PLAN.md v15, sections 3–4, 6, 8, 10–12 + approved decisions (26.11.2026):
--   1. completed_at = the moment of completion (Kyiv month is derived from it); no date choice;
--   2. expense of a completed object: only amount, or cancel; every other field is fixed;
--   3. usage of a completed object: only qty (up or down; stock checked by recost_item), or cancel;
--   4./5. corrections are read from operation_history (no new table or view):
--         correction = old − new (cancel: new = 0), month = Kyiv date of the change,
--         expenses → amount; usages → total_cost (the recost row; the user qty row keeps
--         total_cost unchanged, so nothing is counted twice).
-- final_price / final_materials_cost / final_expenses_cost / final_profit / completed_at never change:
-- columns are not writable by users (stage 2 grants) and trg_object_guard rejects any change after
-- completion. The estimate lock joins trg_completed_object_lock in stage 7 (estimate_lines).

-- ---------------------------------------------------------------------------
-- Time of history rows: clock_timestamp() instead of now()
-- now() is the start of the transaction. A transaction that started before complete_object,
-- waited for the object lock and changed an amount after completion would get
-- changed_at < completed_at, and the correction would be lost. clock_timestamp() is the real moment.
-- trg_history_log is otherwise identical to stage 4 (20261125171402).
-- ---------------------------------------------------------------------------

alter table public.operation_history alter column changed_at set default clock_timestamp();

create or replace function public.trg_history_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_j jsonb := to_jsonb(old) - 'updated_at';
  new_j jsonb;
  src text := coalesce(nullif(current_setting('app.change_source', true), ''), 'user');
begin
  if old.cancelled_at is not null then
    raise exception 'Скасований запис змінити не можна' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Службові поля змінювати не можна' using errcode = '42501';
  end if;
  if new.cancelled_at is not null then
    -- cancellation changes only the cancellation fields
    if (to_jsonb(new) - array['updated_at', 'cancelled_at', 'cancel_reason'])
       is distinct from (old_j - array['cancelled_at', 'cancel_reason']) then
      raise exception 'Під час скасування інші поля змінювати не можна' using errcode = '42501';
    end if;
    new.cancelled_at := now();
  elsif new.cancel_reason is distinct from old.cancel_reason then
    raise exception 'Причину вказують лише під час скасування' using errcode = '42501';
  end if;

  new_j := to_jsonb(new) - 'updated_at';
  if new_j = old_j then
    return new;
  end if;

  if src = 'recost' and not exists (
    select 1 from jsonb_each(new_j) n
    where n.value is distinct from old_j -> n.key and (old_j -> n.key) <> 'null'::jsonb
  ) then
    return new;
  end if;

  -- changed_at = the real moment of this change (clock_timestamp), not the transaction start (now()):
  -- a transaction that began before complete_object and waited for its lock still lands after completed_at
  insert into public.operation_history
    (owner_id, table_name, record_id, action, old_values, new_values, source, changed_at)
  values (
    old.owner_id, tg_table_name, old.id,
    case when new.cancelled_at is not null then 'cancel' else 'update' end,
    old_j, new_j, src, clock_timestamp()
  );
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- complete_object: fixes the final result once; no way back
-- ---------------------------------------------------------------------------

create or replace function public.complete_object(p_object_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  o public.objects;
  v_materials numeric(14, 2);
  v_expenses numeric(14, 2);
  v_status uuid;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  -- lock the object: concurrent new expenses / usages wait and then see it completed
  select * into o from public.objects where id = p_object_id and owner_id = uid for update;
  if not found then
    raise exception 'Об''єкт не знайдено' using errcode = '23503';
  end if;
  if o.completed_at is not null then
    raise exception 'Об''єкт уже завершено' using errcode = '23514';
  end if;
  if o.archived_at is not null then
    raise exception 'Об''єкт в архіві — поверніть його з архіву, щоб завершити' using errcode = '23514';
  end if;
  if o.price is null then
    raise exception 'Вкажіть вартість робіт, щоб завершити об''єкт' using errcode = '23514';
  end if;

  select coalesce(sum(u.total_cost), 0) into v_materials
    from public.usages u where u.object_id = o.id and u.cancelled_at is null;
  select coalesce(sum(e.amount), 0) into v_expenses
    from public.expenses e where e.object_id = o.id and e.cancelled_at is null;
  select s.id into v_status from public.object_statuses s
    where s.owner_id = uid and s.is_completed limit 1;
  if v_status is null then
    raise exception 'Немає системного статусу «Завершено»' using errcode = '23503';
  end if;

  update public.objects set
    completed_at = clock_timestamp(),  -- real moment (see the history note above)
    final_price = o.price,
    final_materials_cost = v_materials,
    final_expenses_cost = v_expenses,
    final_profit = o.price - v_materials - v_expenses,
    status_id = v_status
  where id = o.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- trg_completed_object_lock: expenses and usages of a completed object
-- ---------------------------------------------------------------------------

create or replace function public.trg_completed_object_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_done boolean := false;
  new_done boolean := false;
  fixed_cols text[];
begin
  -- FOR SHARE waits for a running complete_object on the same object
  if tg_op = 'UPDATE' and old.object_id is not null then
    select o.completed_at is not null into old_done
      from public.objects o where o.id = old.object_id for share;
  end if;
  if new.object_id is not null then
    select o.completed_at is not null into new_done
      from public.objects o where o.id = new.object_id for share;
  end if;

  if tg_table_name = 'expenses' then
    if new_done and (tg_op = 'INSERT' or not old_done) then
      raise exception 'Об''єкт завершено: нових витрат немає. Забуту витрату запишіть як загальну витрату поточного місяця'
        using errcode = '42501';
    end if;
    fixed_cols := array['amount', 'cancelled_at', 'cancel_reason', 'updated_at'];
    if tg_op = 'UPDATE' and old_done
       and (to_jsonb(new) - fixed_cols) is distinct from (to_jsonb(old) - fixed_cols) then
      raise exception 'Об''єкт завершено: у витраті можна змінити лише суму або скасувати її'
        using errcode = '42501';
    end if;
  else  -- usages
    if new_done and (tg_op = 'INSERT' or not old_done) then
      raise exception 'Об''єкт завершено: нових матеріалів немає. Змініть кількість у наявному записі'
        using errcode = '42501';
    end if;
    -- total_cost is written by recost_item (e.g. after an old purchase was changed) — allowed
    fixed_cols := array['qty', 'total_cost', 'cancelled_at', 'cancel_reason', 'updated_at'];
    if tg_op = 'UPDATE' and old_done
       and (to_jsonb(new) - fixed_cols) is distinct from (to_jsonb(old) - fixed_cols) then
      raise exception 'Об''єкт завершено: у матеріалі можна змінити лише кількість або скасувати запис'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger expenses_completed_lock before insert or update on public.expenses
  for each row execute function public.trg_completed_object_lock();
create trigger usages_completed_lock before insert or update on public.usages
  for each row execute function public.trg_completed_object_lock();

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all on function public.trg_completed_object_lock() from public, anon, authenticated;
revoke all on function public.trg_history_log() from public, anon, authenticated;
revoke all on function public.complete_object(uuid) from public, anon;
grant execute on function public.complete_object(uuid) to authenticated;
