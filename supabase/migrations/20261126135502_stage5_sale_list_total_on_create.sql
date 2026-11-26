-- Stage 5 fix: save_sale writes list_total when it creates a sale.
-- Before: a new sale was inserted with list_total = 0 and updated afterwards, so trg_history_log
-- recorded a false «list_total 0 → N» change on every new sale (found by supabase/tests/stage5_sales.sql).
-- Only that is changed: the list total of the request is computed before the insert.
-- Money, stock, revenue split, edit/cancel rules and privileges are exactly as in 20261126134024.

create or replace function public.save_sale(
  p_id uuid,
  p_is_new boolean,
  p_date date,
  p_client_id uuid,
  p_buyer_name text,
  p_amount_received numeric,
  p_comment text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_sale public.sales;
  v_buyer text := btrim(coalesce(p_buyer_name, ''));
  v_comment text := coalesce(p_comment, '');
  v_inserted uuid;
  v_list_total numeric(14, 2);
  v_received_k numeric;
  v_items uuid[];
  v_qtys numeric[];
  v_prices numeric[];
  v_touched uuid[];
  v_wanted jsonb;
  v_stored jsonb;
  r record;
begin
  if uid is null then
    raise exception 'Потрібно увійти' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'Немає ідентифікатора продажу' using errcode = '23514';
  end if;

  -- ---- checks of the request -------------------------------------------------
  perform public.check_business_date(p_date);
  if p_amount_received is null or p_amount_received < 0 then
    raise exception 'Вкажіть, скільки фактично отримано (0 або більше)' using errcode = '23514';
  end if;
  if p_amount_received <> round(p_amount_received, 2) then
    raise exception 'Сума — не більше 2 знаків після коми' using errcode = '23514';
  end if;
  if p_client_id is not null and v_buyer <> '' then
    raise exception 'Покупець — або клієнт, або ім''я текстом, не обидва' using errcode = '23514';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Додайте хоча б один товар' using errcode = '23514';
  end if;

  if exists (select 1 from jsonb_array_elements(p_lines) as e(j) where jsonb_typeof(e.j) <> 'object') then
    raise exception 'Неправильний рядок продажу' using errcode = '23514';
  end if;
  -- the request lines, in the order of the form
  select array_agg((e.j ->> 'item_id')::uuid order by e.ord),
         array_agg((e.j ->> 'qty')::numeric order by e.ord),
         array_agg((e.j ->> 'list_price')::numeric order by e.ord)
    into v_items, v_qtys, v_prices
    from jsonb_array_elements(p_lines) with ordinality as e(j, ord);

  if array_position(v_items, null) is not null then
    raise exception 'Виберіть товар у кожному рядку' using errcode = '23514';
  end if;
  if cardinality(v_items) <> (select count(distinct x) from unnest(v_items) x) then
    raise exception 'Товар повторюється — один товар, один рядок' using errcode = '23514';
  end if;
  for r in select * from unnest(v_items, v_qtys, v_prices) as q(item_id, qty, list_price) loop
    perform public.stock_check_qty(r.qty);
    if r.list_price is null or r.list_price < 0 then
      raise exception 'Ціна не може бути від''ємною' using errcode = '23514';
    end if;
    if r.list_price <> round(r.list_price, 4) then
      raise exception 'Ціна — не більше 4 знаків після коми' using errcode = '23514';
    end if;
  end loop;

  -- normalised request, to recognise a repeated identical create
  v_wanted := jsonb_build_object(
    'date', p_date, 'client_id', p_client_id, 'buyer_name', v_buyer,
    'amount_received', round(p_amount_received, 2), 'comment', v_comment,
    'lines', (select jsonb_agg(jsonb_build_array(q.item_id, round(q.qty, 3), round(q.list_price, 4)) order by q.item_id)
              from unnest(v_items, v_qtys, v_prices) as q(item_id, qty, list_price))
  );

  -- list total of the request (the same rounding as the lines below)
  select coalesce(sum(round(q.qty * q.list_price, 2)), 0) into v_list_total
    from unnest(v_qtys, v_prices) as q(qty, list_price);

  -- ---- header: create (idempotent) or lock for change ------------------------
  if coalesce(p_is_new, false) then
    -- list_total is written right away: a new sale must not get a «0 → total» history entry
    insert into public.sales (id, owner_id, date, client_id, buyer_name, list_total, amount_received, comment)
    values (p_id, uid, p_date, p_client_id, v_buyer, v_list_total, p_amount_received, v_comment)
    on conflict (id) do nothing
    returning id into v_inserted;

    if v_inserted is null then
      -- the id already exists (a repeat or a concurrent identical request)
      select * into v_sale from public.sales where id = p_id for update;
      if v_sale.owner_id is distinct from uid or v_sale.cancelled_at is not null then
        raise exception 'Цей продаж уже збережено — відкрийте його, щоб змінити' using errcode = '23505';
      end if;
      v_stored := jsonb_build_object(
        'date', v_sale.date, 'client_id', v_sale.client_id, 'buyer_name', v_sale.buyer_name,
        'amount_received', v_sale.amount_received, 'comment', v_sale.comment,
        'lines', (select jsonb_agg(jsonb_build_array(si.item_id, si.qty, si.list_price) order by si.item_id)
                  from public.sale_items si where si.sale_id = p_id and si.cancelled_at is null)
      );
      if v_stored = v_wanted then
        return p_id;  -- same request again: nothing to do, no second write-off, no second money
      end if;
      raise exception 'Цей продаж уже збережено — відкрийте його, щоб змінити' using errcode = '23505';
    end if;
    select * into v_sale from public.sales where id = p_id;
  else
    select * into v_sale from public.sales where id = p_id and owner_id = uid for update;
    if not found then
      raise exception 'Продаж не знайдено' using errcode = '23503';
    end if;
    -- a cancelled sale is rejected by trg_history_log on the update below
  end if;

  -- client: own and not archived when new or changed
  if p_client_id is not null and (coalesce(p_is_new, false) or p_client_id is distinct from v_sale.client_id) then
    perform 1 from public.clients c
      where c.id = p_client_id and c.owner_id = uid and c.archived_at is null;
    if not found then
      raise exception 'Клієнта не знайдено або він в архіві' using errcode = '23503';
    end if;
  end if;

  -- items: own; a newly added item must not be archived
  for r in
    select q.item_id, i.owner_id, i.archived_at,
           exists (select 1 from public.sale_items si
                   where si.sale_id = p_id and si.item_id = q.item_id and si.cancelled_at is null) as kept
    from unnest(v_items) as q(item_id) left join public.items i on i.id = q.item_id
  loop
    if r.owner_id is distinct from uid or (not r.kept and r.archived_at is not null) then
      raise exception 'Товар не знайдено або він в архіві' using errcode = '23503';
    end if;
  end loop;

  -- items touched by this call (before the change): recost them all afterwards
  select array_agg(distinct x order by x) into v_touched from (
    select si.item_id as x from public.sale_items si where si.sale_id = p_id and si.cancelled_at is null
    union select unnest(v_items)
  ) t;

  -- ---- header fields ----------------------------------------------------------
  if not coalesce(p_is_new, false) then
    update public.sales set
      date = p_date, client_id = p_client_id, buyer_name = v_buyer,
      amount_received = p_amount_received, comment = v_comment
    where id = p_id;
  end if;

  -- ---- lines: remove, change, add ---------------------------------------------
  update public.sale_items si set cancelled_at = now(), cancel_reason = 'Прибрано під час зміни продажу'
    where si.sale_id = p_id and si.cancelled_at is null
      and not (si.item_id = any (v_items));

  update public.sale_items si set
    qty = q.qty, list_price = q.list_price, list_amount = round(q.qty * q.list_price, 2)
  from unnest(v_items, v_qtys, v_prices) as q(item_id, qty, list_price)
  where si.sale_id = p_id and si.cancelled_at is null and si.item_id = q.item_id
    and (si.qty is distinct from q.qty or si.list_price is distinct from q.list_price);

  for r in
    select q.item_id, q.qty, q.list_price
    from unnest(v_items, v_qtys, v_prices) with ordinality as q(item_id, qty, list_price, pos)
    where not exists (select 1 from public.sale_items si
                      where si.sale_id = p_id and si.item_id = q.item_id and si.cancelled_at is null)
    order by q.pos
  loop
    insert into public.sale_items (owner_id, sale_id, item_id, qty, list_price, list_amount)
    values (uid, p_id, r.item_id, r.qty, r.list_price, round(r.qty * r.list_price, 2));
  end loop;

  -- ---- list total and revenue split ------------------------------------------
  select coalesce(sum(list_amount), 0) into v_list_total
    from public.sale_items where sale_id = p_id and cancelled_at is null;
  update public.sales set list_total = v_list_total
    where id = p_id and list_total is distinct from v_list_total;

  -- proportional to list_amount (list total 0 → to qty); kopecks floored, the rest one by one to
  -- the largest dropped fraction, ties → earlier line (seq); Σ revenue = amount_received.
  v_received_k := round(p_amount_received * 100);
  perform set_config('app.change_source', 'recost', true);
  with l as (
    select si.id, si.seq,
           case when v_list_total > 0 then si.list_amount else si.qty end as basis
    from public.sale_items si where si.sale_id = p_id and si.cancelled_at is null
  ),
  e as (
    select l.id, l.seq, v_received_k * l.basis / sum(l.basis) over () as exact from l
  ),
  f as (
    select e.id, e.seq, floor(e.exact) as fl, e.exact - floor(e.exact) as fr from e
  ),
  k as (
    select f.id,
           f.fl + case when row_number() over (order by f.fr desc, f.seq)
                            <= v_received_k - sum(f.fl) over () then 1 else 0 end as kop
    from f
  )
  update public.sale_items si set revenue = k.kop / 100
  from k where si.id = k.id and si.revenue is distinct from k.kop / 100;
  perform set_config('app.change_source', '', true);

  -- ---- stock: recost every touched item, in id order ----------------------------
  for r in select x as item_id from unnest(v_touched) x order by x loop
    perform public.recost_item(r.item_id);
  end loop;

  return p_id;
end;
$$;

revoke all on function public.save_sale(uuid, boolean, date, uuid, text, numeric, text, jsonb) from public, anon;
grant execute on function public.save_sale(uuid, boolean, date, uuid, text, numeric, text, jsonb) to authenticated;
