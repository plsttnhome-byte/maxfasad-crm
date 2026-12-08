-- Archive of an object that is not completed (agreed with the owner on 08.12.2026, finding З-4).
-- The result of an object (price − materials − expenses) reaches the business profit only through
-- complete_object(), and an archived object cannot be completed. So an object that already has money
-- or materials must be completed (with its real price, 0 is allowed) before it goes to the archive;
-- otherwise its result would never reach the profit.
--
-- Rule: the FIRST archiving (archived_at NULL → a date) of an object that is NOT completed is refused
-- while it has at least one active (not cancelled) payment, expense or usage.
-- Allowed: completed objects; empty objects; objects whose records are all cancelled; restoring from
-- the archive and any other change of an archived object (the check runs only on that transition).
--
-- trg_object_guard is an exact copy of its latest version (20261130183804) plus this one check.
-- No other logic, data or privileges change (create or replace keeps the trigger and the grants).

create or replace function public.trg_object_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  st record;
begin
  if tg_op = 'UPDATE' and old.completed_at is not null then
    -- price: only correct_completed_price() (it sets app.price_correction for its own transaction)
    if (new.price is distinct from old.price
        and coalesce(current_setting('app.price_correction', true), '') <> 'on')
       or new.status_id is distinct from old.status_id
       or new.completed_at is distinct from old.completed_at
       or new.final_price is distinct from old.final_price
       or new.final_materials_cost is distinct from old.final_materials_cost
       or new.final_expenses_cost is distinct from old.final_expenses_cost
       or new.final_profit is distinct from old.final_profit then
      raise exception 'Об''єкт завершено: вартість, статус і фінальний результат змінити не можна'
        using errcode = '42501';
    end if;
    if new.estimate_approved_at is distinct from old.estimate_approved_at
       or new.estimate_changed_at is distinct from old.estimate_changed_at then
      raise exception 'Об''єкт завершено: кошторис лише для перегляду' using errcode = '42501';
    end if;
  end if;

  -- archive of a not completed object: only without active payments, expenses and materials
  if tg_op = 'UPDATE' and old.archived_at is null and new.archived_at is not null
     and new.completed_at is null
     and (exists (select 1 from public.client_payments p
                   where p.object_id = new.id and p.cancelled_at is null)
          or exists (select 1 from public.expenses e
                      where e.object_id = new.id and e.cancelled_at is null)
          or exists (select 1 from public.usages u
                      where u.object_id = new.id and u.cancelled_at is null)) then
    raise exception 'Об''єкт не завершено, а в ньому вже є оплати, витрати чи матеріали. Щоб вони потрапили в прибуток, завершіть об''єкт з фактичною ціною (можна 0) або скасуйте помилкові записи. Потім його можна перенести в архів'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.estimate_approved_at is distinct from old.estimate_approved_at then
    if old.archived_at is not null and new.archived_at is not null then
      raise exception 'Об''єкт в архіві: кошторис лише для перегляду' using errcode = '42501';
    end if;
    if new.estimate_approved_at is not null then
      perform 1 from public.estimate_lines l where l.object_id = new.id and l.section = 'client';
      if not found then
        raise exception 'У кошторисі для клієнта немає рядків' using errcode = '23514';
      end if;
      new.estimate_approved_at := clock_timestamp();
    end if;
  end if;

  -- client is optional (this migration); when set — own, not archived
  if new.client_id is not null and (tg_op = 'INSERT' or new.client_id is distinct from old.client_id) then
    perform 1 from public.clients c
      where c.id = new.client_id and c.owner_id = new.owner_id and c.archived_at is null;
    if not found then
      raise exception 'Клієнта не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;

  if new.status_id is null then
    select s.id into new.status_id from public.object_statuses s
      where s.owner_id = new.owner_id and not s.is_hidden and not s.is_completed
      order by s.sort, s.name limit 1;
  end if;

  if tg_op = 'INSERT' or new.status_id is distinct from old.status_id then
    select s.* into st from public.object_statuses s
      where s.id = new.status_id and s.owner_id = new.owner_id;
    if not found or st.is_hidden then
      raise exception 'Статус не знайдено або його сховано' using errcode = '23503';
    end if;
    if st.is_completed and (new.completed_at is null or (tg_op = 'UPDATE' and old.completed_at is not null)) then
      raise exception 'Статус «завершено» ставиться лише кнопкою «Завершити об''єкт»'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.trg_object_guard() from public, anon, authenticated;
