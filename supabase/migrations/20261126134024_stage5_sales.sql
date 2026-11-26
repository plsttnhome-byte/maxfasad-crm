-- Stage 5: sales — paid sales of stock items, revenue split by the largest remainder,
-- sale lines as stock outflows in recost_item, edit in place, cancel, history.
-- docs/PLAN.md v15, sections 3–8, 10–11 + approved decisions (26.11.2026):
--   * sale_items get cancelled_at / cancel_reason: a line removed while editing stays in history
--     and is ignored everywhere (stock, cost, revenue, money);
--   * amount_received may be above the list total (only ≥ 0);
--   * the client creates the sale id in advance; a repeated identical create is a no-op,
--     a different one with the same id is rejected (never overwrites);
--   * buyer: an existing client, OR a typed name, OR nobody — never both.
-- Money rules are unchanged: money in = amount_received (sale date); profit = received − cost;
-- purchases never enter profit; sales never touch objects.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.sales (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  date date not null,
  client_id uuid references public.clients (id),
  buyer_name text not null default '' check (char_length(buyer_name) <= 200),
  list_total numeric(14, 2) not null default 0 check (list_total >= 0),
  amount_received numeric(14, 2) not null check (amount_received >= 0),
  comment text not null default '' check (char_length(comment) <= 500),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- buyer: client OR typed name OR nobody
  constraint sales_buyer_kind check (client_id is null or buyer_name = '')
);
create index sales_owner_date_idx on public.sales (owner_id, date);
create index sales_owner_client_idx on public.sales (owner_id, client_id) where client_id is not null;

create table public.sale_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  sale_id uuid not null references public.sales (id),
  item_id uuid not null references public.items (id),
  qty numeric(14, 3) not null check (qty > 0),
  list_price numeric(14, 4) not null check (list_price >= 0),
  list_amount numeric(14, 2) not null check (list_amount >= 0),
  -- share of amount_received; null only between the write and the split in the same transaction
  revenue numeric(14, 2) check (revenue >= 0),
  -- cost of goods sold; null only between the write and recost_item in the same transaction
  cost numeric(14, 2) check (cost >= 0),
  seq bigint not null default nextval('public.stock_seq'),
  cancelled_at timestamptz,
  cancel_reason text not null default '' check (char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sale_items_sale_idx on public.sale_items (sale_id, seq);
create index sale_items_owner_item_idx on public.sale_items (owner_id, item_id, seq);
-- one item = one active line per sale (removed lines do not count; the item can be added again)
create unique index sale_items_sale_item_active_key
  on public.sale_items (sale_id, item_id) where cancelled_at is null;

-- ---------------------------------------------------------------------------
-- recost_item: same algorithm as stage 4, sale lines added as outflows
-- (an active line of an active sale; the sale's business date; ordered with usages by seq).
-- ---------------------------------------------------------------------------

create or replace function public.recost_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  it record;
  r record;
  q numeric(14, 3) := 0;
  v numeric(14, 2) := 0;
  v_cost numeric(14, 2);
  last_avg numeric(14, 4);
  last_price numeric(14, 4);
  unit_name text;
begin
  select * into it from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Товар не знайдено' using errcode = '23503';
  end if;
  select u.name into unit_name from public.units u where u.id = it.unit_id;

  perform set_config('app.change_source', 'recost', true);

  for r in
    select 0 as ord, 'purchase'::text as kind, p.id, p.date, p.seq, p.qty, p.unit_cost,
           null::numeric as old_cost
      from public.purchases p where p.item_id = p_item_id and p.cancelled_at is null
    union all
    select 1, 'usage', u.id, u.date, u.seq, u.qty, null, u.total_cost
      from public.usages u where u.item_id = p_item_id and u.cancelled_at is null
    union all
    select 1, 'sale', si.id, s.date, si.seq, si.qty, null, si.cost
      from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p_item_id and si.cancelled_at is null and s.cancelled_at is null
    order by date, ord, seq
  loop
    if r.ord = 0 then
      q := q + r.qty;
      v := v + round(r.qty * r.unit_cost, 2);
      last_price := r.unit_cost;
    else
      if r.qty > q then
        raise exception 'Не вистачає товару «%»: на % було б % %, а списується %',
          it.name, to_char(r.date, 'DD.MM.YYYY'),
          replace(trim_scale(q)::text, '.', ','), unit_name,
          replace(trim_scale(r.qty)::text, '.', ',')
          using errcode = '23514';
      end if;
      v_cost := case when r.qty = q then v else round(r.qty * v / q, 2) end;
      q := q - r.qty;
      v := v - v_cost;
      if r.old_cost is distinct from v_cost then
        if r.kind = 'usage' then
          update public.usages set total_cost = v_cost where id = r.id;
        else
          update public.sale_items set cost = v_cost where id = r.id;
        end if;
      end if;
    end if;
    if q > 0 then
      last_avg := round(v / q, 4);
    end if;
  end loop;

  update public.items set
    stock_qty = q,
    stock_value = v,
    avg_cost = coalesce(last_avg, it.avg_cost),
    last_purchase_price = coalesce(last_price, it.last_purchase_price)
  where id = p_item_id;

  perform set_config('app.change_source', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- trg_item_unit_guard: sale lines are stock records too (unit fixed after the first one)
-- ---------------------------------------------------------------------------

create or replace function public.trg_item_unit_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id then
    perform 1 from public.units u
      where u.id = new.unit_id and u.owner_id = new.owner_id and not u.is_hidden;
    if not found then
      raise exception 'Одиницю не знайдено або її сховано' using errcode = '23503';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.unit_id is distinct from old.unit_id then
    if exists (select 1 from public.purchases p where p.item_id = old.id)
       or exists (select 1 from public.usages u where u.item_id = old.id)
       or exists (select 1 from public.sale_items si where si.item_id = old.id) then
      raise exception 'Одиницю не можна змінити: товар уже має закупівлі, використання або продажі'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- save_sale: create (p_is_new) or change a sale with all its lines in one call.
-- p_lines: [{"item_id": uuid, "qty": number, "list_price": number}, …] — the whole new set of lines.
--   * kept item   → its active line is changed in place (qty, list_price);
--   * missing item → its active line is removed (cancelled_at, stays in history);
--   * new item    → a new line (also when the item was removed earlier).
-- Then: list amounts, list_total, revenue split (largest remainder, ties → seq), recost of every
-- touched item in id order. Any error (e.g. stock < 0 on any date) rolls the whole call back.
-- Repeated create with the same id: identical data → returns the id, nothing changes;
-- different data → rejected. Concurrent creates with one id are serialised by the primary key.
-- ---------------------------------------------------------------------------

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

  -- ---- header: create (idempotent) or lock for change ------------------------
  if coalesce(p_is_new, false) then
    insert into public.sales (id, owner_id, date, client_id, buyer_name, amount_received, comment)
    values (p_id, uid, p_date, p_client_id, v_buyer, p_amount_received, v_comment)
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

-- ---------------------------------------------------------------------------
-- cancel_sale: the sale and its active lines are cancelled; goods return to stock (recost).
-- ---------------------------------------------------------------------------

create or replace function public.cancel_sale(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  perform 1 from public.sales where id = p_id and owner_id = auth.uid() for update;
  if not found then
    raise exception 'Продаж не знайдено' using errcode = '23503';
  end if;
  -- header first: a second cancel is rejected here by trg_history_log
  update public.sales set cancelled_at = now(), cancel_reason = coalesce(btrim(p_reason), '')
    where id = p_id;
  for r in
    select si.id, si.item_id from public.sale_items si
    where si.sale_id = p_id and si.cancelled_at is null order by si.item_id
  loop
    update public.sale_items set cancelled_at = now(), cancel_reason = 'Продаж скасовано' where id = r.id;
  end loop;
  for r in
    select distinct si.item_id from public.sale_items si where si.sale_id = p_id order by si.item_id
  loop
    perform public.recost_item(r.item_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers: history, updated_at, forbid delete
-- ---------------------------------------------------------------------------

create trigger sales_history before update on public.sales
  for each row execute function public.trg_history_log();
create trigger sale_items_history before update on public.sale_items
  for each row execute function public.trg_history_log();

create trigger sales_updated_at before update on public.sales
  for each row execute function public.trg_set_updated_at();
create trigger sale_items_updated_at before update on public.sale_items
  for each row execute function public.trg_set_updated_at();

create trigger sales_no_delete before delete on public.sales
  for each row execute function public.trg_forbid_delete();
create trigger sale_items_no_delete before delete on public.sale_items
  for each row execute function public.trg_forbid_delete();

-- ---------------------------------------------------------------------------
-- RLS and grants: read own rows; writes only through save_sale / cancel_sale
-- ---------------------------------------------------------------------------

alter table public.sales enable row level security;
alter table public.sale_items enable row level security;

create policy "owner select" on public.sales for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "owner select" on public.sale_items for select to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.sales, public.sale_items from anon, authenticated;
grant select on public.sales to authenticated;
grant select on public.sale_items to authenticated;

-- ---------------------------------------------------------------------------
-- v_stock_history: + sale lines (kind 'sale'); used_after also counts sales.
-- Existing columns unchanged; sale_id and buyer appended.
-- ---------------------------------------------------------------------------

create or replace view public.v_stock_history
with (security_invoker = true)
as
select
  p.id, p.owner_id, 'purchase'::text as kind, p.date, p.seq, p.item_id,
  i.name as item_name, un.name as unit_name,
  p.qty, p.unit_cost, p.total as amount,
  null::uuid as object_id, null::text as object_address,
  p.comment, p.cancelled_at, p.cancel_reason, p.created_at,
  (
    exists (
      select 1 from public.usages u
      where u.item_id = p.item_id and u.cancelled_at is null and u.date >= p.date
    )
    or exists (
      select 1 from public.sale_items si join public.sales s on s.id = si.sale_id
      where si.item_id = p.item_id and si.cancelled_at is null and s.cancelled_at is null
        and s.date >= p.date
    )
  ) as used_after,
  null::uuid as sale_id,
  null::text as buyer
from public.purchases p
join public.items i on i.id = p.item_id
join public.units un on un.id = i.unit_id
union all
select
  u.id, u.owner_id, 'usage', u.date, u.seq, u.item_id,
  i.name, un.name,
  u.qty, case when u.qty > 0 then round(u.total_cost / u.qty, 4) end, u.total_cost,
  u.object_id, o.address,
  u.comment, u.cancelled_at, u.cancel_reason, u.created_at,
  false,
  null::uuid,
  null::text
from public.usages u
join public.items i on i.id = u.item_id
join public.units un on un.id = i.unit_id
join public.objects o on o.id = u.object_id
union all
select
  si.id, si.owner_id, 'sale', s.date, si.seq, si.item_id,
  i.name, un.name,
  si.qty, case when si.qty > 0 then round(si.cost / si.qty, 4) end, si.cost,
  null::uuid, null::text,
  s.comment, coalesce(si.cancelled_at, s.cancelled_at),
  case when si.cancelled_at is not null then si.cancel_reason else s.cancel_reason end,
  si.created_at,
  false,
  s.id,
  coalesce(c.name, nullif(s.buyer_name, ''))
from public.sale_items si
join public.sales s on s.id = si.sale_id
join public.items i on i.id = si.item_id
join public.units un on un.id = i.unit_id
left join public.clients c on c.id = s.client_id;

grant select on public.v_stock_history to authenticated;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all on function public.recost_item(uuid) from public, anon, authenticated;
revoke all on function public.trg_item_unit_guard() from public, anon, authenticated;
revoke all on function public.save_sale(uuid, boolean, date, uuid, text, numeric, text, jsonb) from public, anon;
revoke all on function public.cancel_sale(uuid, text) from public, anon;
grant execute on function public.save_sale(uuid, boolean, date, uuid, text, numeric, text, jsonb) to authenticated;
grant execute on function public.cancel_sale(uuid, text) to authenticated;
