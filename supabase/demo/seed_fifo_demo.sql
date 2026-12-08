-- A small demo set for FIFO in the test project (maxfasad-crm-test only), created with the SAME
-- functions the CRM screens call (save_purchase, save_usage, save_sale, complete_object) and plain
-- inserts where the screens insert directly (clients, objects, items, payments, expenses).
-- Not a migration. No BEGIN / COMMIT here — the wrapper decides: ROLLBACK (dry run) or COMMIT.
-- The wrapper sets the owner first:  select set_config('demo.owner', '<auth user id>', true);
-- Every expected amount is checked at the end; any mismatch aborts the whole transaction.

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('demo.owner'), 'role', 'authenticated')::text, true);

do $$
declare
  me uuid := current_setting('demo.owner')::uuid;
  bag uuid; pcs uuid; roll uuid; bucket uuid;
  c_work uuid; c_transport uuid; c_rent uuid;
  olena uuid; fasad uuid;
  irpin uuid; bucha uuid; hostomel uuid;
  glue uuid; foam uuid; mesh uuid; plaster uuid; primer uuid;
  sale uuid := gen_random_uuid();
  fp numeric;
begin
  if auth.uid() is distinct from me then
    raise exception 'Seed must run as the owner';
  end if;
  perform public.ensure_starter_data();

  select id into bag from public.units where name = 'мішок' and not is_hidden;
  select id into pcs from public.units where name = 'шт' and not is_hidden;
  select id into roll from public.units where name = 'рулон' and not is_hidden;
  select id into bucket from public.units where name = 'відро' and not is_hidden;
  select id into c_work from public.expense_categories where name = 'Робота' and not is_hidden;
  select id into c_transport from public.expense_categories where name = 'Транспорт / паливо' and not is_hidden;
  select id into c_rent from public.expense_categories where name = 'Оренда' and not is_hidden;
  if bag is null or pcs is null or roll is null or bucket is null
     or c_work is null or c_transport is null or c_rent is null then
    raise exception 'A unit or category is missing';
  end if;

  -- ---------- clients and objects ----------
  insert into public.clients (name, phone) values ('Олена Коваль', '') returning id into olena;
  insert into public.clients (name, phone) values ('ТОВ «Фасад-Сервіс»', '') returning id into fasad;
  insert into public.objects (client_id, address, name, price, start_date, facade_area_m2)
    values (olena, 'Ірпінь, вул. Садова 10', 'Ірпінь, вул. Садова 10', 180000, date '2026-11-04', 220)
    returning id into irpin;
  insert into public.objects (client_id, address, name, price, start_date, facade_area_m2)
    values (olena, 'Буча, вул. Вокзальна 5', 'Буча, вул. Вокзальна 5', 95000, date '2026-11-18', 110)
    returning id into bucha;
  insert into public.objects (client_id, address, name, price, start_date, facade_area_m2)
    values (olena, 'Гостомель, вул. Мирна 2', 'Гостомель, вул. Мирна 2', 60000, date '2026-11-10', 70)
    returning id into hostomel;

  -- ---------- items and purchases (two prices where FIFO matters) ----------
  insert into public.items (name, unit_id) values ('Клей для пінопласту, 25 кг', bag) returning id into glue;
  insert into public.items (name, unit_id) values ('Пінопласт ПСБ-С 25, 50 мм', pcs) returning id into foam;
  insert into public.items (name, unit_id) values ('Сітка фасадна 160 г/м²', roll) returning id into mesh;
  insert into public.items (name, unit_id) values ('Штукатурка «короїд» 2 мм, 25 кг', bag) returning id into plaster;
  insert into public.items (name, unit_id) values ('Ґрунтовка глибокого проникнення, 10 л', bucket) returning id into primer;

  perform public.save_purchase(null, date '2026-11-03', glue, 20, 280, '');
  perform public.save_purchase(null, date '2026-11-17', glue, 20, 300, 'подорожчав');
  perform public.save_purchase(null, date '2026-11-03', foam, 200, 38, '');
  perform public.save_purchase(null, date '2026-11-20', foam, 100, 42, '');
  perform public.save_purchase(null, date '2026-11-03', mesh, 10, 1150, '');
  perform public.save_purchase(null, date '2026-11-05', plaster, 30, 480, '');
  perform public.save_purchase(null, date '2026-11-25', plaster, 20, 495, '');
  perform public.save_purchase(null, date '2026-11-05', primer, 10, 410, '');

  -- ---------- completed object: materials + work, then completion ----------
  perform public.save_usage(null, date '2026-11-12', hostomel, plaster, 10, '');
  perform public.save_usage(null, date '2026-11-12', hostomel, mesh, 2, '');
  insert into public.expenses (object_id, category_id, date, amount, title, comment)
    values (hostomel, c_work, date '2026-11-20', 20000, 'Бригада', '');
  insert into public.client_payments (object_id, date, amount, comment)
    values (hostomel, date '2026-11-28', 60000, 'повний розрахунок');
  perform public.complete_object(hostomel);

  -- ---------- active objects ----------
  perform public.save_usage(null, date '2026-11-06', irpin, glue, 15, '');
  perform public.save_usage(null, date '2026-11-06', irpin, foam, 150, '');
  perform public.save_usage(null, date '2026-11-07', irpin, primer, 4, '');
  perform public.save_usage(null, date '2026-11-20', bucha, glue, 10, '');
  perform public.save_usage(null, date '2026-11-21', bucha, foam, 80, '');
  insert into public.expenses (object_id, category_id, date, amount, title, comment)
    values (irpin, c_work, date '2026-11-25', 25000, 'Бригада, утеплення', '');
  insert into public.expenses (object_id, category_id, date, amount, title, comment)
    values (bucha, c_transport, date '2026-11-19', 1500, 'Доставка матеріалів', '');
  insert into public.client_payments (object_id, date, amount, comment)
    values (irpin, date '2026-11-04', 50000, 'аванс');
  insert into public.client_payments (object_id, date, amount, comment)
    values (bucha, date '2026-11-19', 30000, 'аванс');

  -- ---------- general expense and a sale ----------
  insert into public.expenses (object_id, category_id, date, amount, title, comment)
    values (null, c_rent, date '2026-11-01', 8000, 'Оренда складу', '');
  perform public.save_sale(sale, true, date '2026-11-26', fasad, '', 4350, '',
    jsonb_build_array(
      jsonb_build_object('item_id', plaster, 'qty', '5', 'list_price', '650'),
      jsonb_build_object('item_id', primer, 'qty', '2', 'list_price', '550')));

  -- ======================= expected numbers (FIFO by date) =======================
  -- usages
  perform 1 from public.usages u where u.object_id = hostomel and u.item_id = plaster and u.total_cost = 4800;   -- 10 × 480
  if not found then raise exception 'Гостомель штукатурка ≠ 4 800'; end if;
  perform 1 from public.usages u where u.object_id = hostomel and u.item_id = mesh and u.total_cost = 2300;      -- 2 × 1 150
  if not found then raise exception 'Гостомель сітка ≠ 2 300'; end if;
  perform 1 from public.usages u where u.object_id = irpin and u.item_id = glue and u.total_cost = 4200;         -- 15 × 280
  if not found then raise exception 'Ірпінь клей ≠ 4 200'; end if;
  perform 1 from public.usages u where u.object_id = irpin and u.item_id = foam and u.total_cost = 5700;         -- 150 × 38
  if not found then raise exception 'Ірпінь пінопласт ≠ 5 700'; end if;
  perform 1 from public.usages u where u.object_id = irpin and u.item_id = primer and u.total_cost = 1640;       -- 4 × 410
  if not found then raise exception 'Ірпінь ґрунтовка ≠ 1 640'; end if;
  perform 1 from public.usages u where u.object_id = bucha and u.item_id = glue and u.total_cost = 2900;         -- 5 × 280 + 5 × 300
  if not found then raise exception 'Буча клей ≠ 2 900'; end if;
  perform 1 from public.usages u where u.object_id = bucha and u.item_id = foam and u.total_cost = 3160;         -- 50 × 38 + 30 × 42
  if not found then raise exception 'Буча пінопласт ≠ 3 160'; end if;
  -- sale: 5 × 480 = 2 400 and 2 × 410 = 820
  perform 1 from public.sale_items where sale_id = sale and item_id = plaster and cost = 2400 and revenue = 3250;
  if not found then raise exception 'Продаж штукатурка ≠ 2 400 / 3 250'; end if;
  perform 1 from public.sale_items where sale_id = sale and item_id = primer and cost = 820 and revenue = 1100;
  if not found then raise exception 'Продаж ґрунтовка ≠ 820 / 1 100'; end if;
  -- completed object: 60 000 − 7 100 − 20 000
  select final_profit into fp from public.objects where id = hostomel;
  if fp is distinct from 32900 then raise exception 'Гостомель прибуток % ≠ 32 900', fp; end if;
  -- stock
  perform 1 from public.items where id = glue and stock_qty = 15 and stock_value = 4500;         -- 15 × 300
  if not found then raise exception 'Склад клей ≠ 15 / 4 500'; end if;
  perform 1 from public.items where id = foam and stock_qty = 70 and stock_value = 2940;         -- 70 × 42
  if not found then raise exception 'Склад пінопласт ≠ 70 / 2 940'; end if;
  perform 1 from public.items where id = mesh and stock_qty = 8 and stock_value = 9200;          -- 8 × 1 150
  if not found then raise exception 'Склад сітка ≠ 8 / 9 200'; end if;
  perform 1 from public.items where id = plaster and stock_qty = 35 and stock_value = 17100;     -- 15 × 480 + 20 × 495
  if not found then raise exception 'Склад штукатурка ≠ 35 / 17 100'; end if;
  perform 1 from public.items where id = primer and stock_qty = 4 and stock_value = 1640;        -- 4 × 410
  if not found then raise exception 'Склад ґрунтовка ≠ 4 / 1 640'; end if;
end $$;

reset role;
