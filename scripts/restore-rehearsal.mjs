// Rehearsal of a restore on a database that already has data (the test project): the SAME SQL as
// `restore-backup.mjs data` (scripts/restore-lib.mjs), but into a temporary user with fresh ids,
// followed by checks of the restored CRM, all in ONE transaction that ends with ROLLBACK —
// nothing is left in the database (only stock_seq numbers used by the new test records are skipped,
// as in npm run db:test).
//
//   node scripts/restore-rehearsal.mjs <backup.zip> --yes
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { load, restoreBodySql, RestoreError, TABLES } from './restore-lib.mjs'

const [file] = process.argv.slice(2)
let backup
try {
  backup = load(file)
} catch (error) {
  console.error(`✗ ${error instanceof RestoreError ? error.message : error}`)
  process.exit(1)
}

// a temporary owner and NEW ids for every record, so nothing collides with the data already there
const owner = randomUUID()
const ids = new Map([[backup.data.owner_id, owner]])
const json = JSON.stringify(backup.data.tables).replace(
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
  (id) => {
    if (!ids.has(id)) ids.set(id, randomUUID())
    return ids.get(id)
  },
)
const tables = JSON.parse(json)
const expected = { counts: backup.data.counts, totals: backup.data.totals }
const n = (t) => backup.data.counts[t]

const sql = `begin;
insert into auth.users (id, aud, role, email)
  values ('${owner}', 'authenticated', 'authenticated', 'restore-rehearsal@test.local');

${restoreBodySql({ tables, owner, expected })}

create temporary table rehearsal (step int generated always as identity, check_name text, result text) on commit drop;
grant select, insert on rehearsal to authenticated;

-- 1. stock caches and FIFO records are consistent: recomputing every item gives the same numbers
do $$
declare
  me uuid := '${owner}';
  before jsonb; after jsonb; i uuid;
begin
  select jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_array(id, stock_qty, stock_value) order by id) from public.items where owner_id = me),
    'usages', (select sum(total_cost) from public.usages where owner_id = me and cancelled_at is null),
    'sales', (select sum(cost) from public.sale_items where owner_id = me and cancelled_at is null),
    'writeoffs', (select sum(total_cost) from public.stock_adjustments where owner_id = me and cancelled_at is null))
    into before;
  for i in select id from public.items where owner_id = me order by id loop
    perform public.recost_item(i);
  end loop;
  select jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_array(id, stock_qty, stock_value) order by id) from public.items where owner_id = me),
    'usages', (select sum(total_cost) from public.usages where owner_id = me and cancelled_at is null),
    'sales', (select sum(cost) from public.sale_items where owner_id = me and cancelled_at is null),
    'writeoffs', (select sum(total_cost) from public.stock_adjustments where owner_id = me and cancelled_at is null))
    into after;
  if before <> after then
    raise exception 'FAIL FIFO: recomputed stock differs from the restored one: % → %', before, after;
  end if;
  insert into rehearsal (check_name, result) values
    ('склад і FIFO: перерахунок усіх товарів дав ті самі залишки й собівартість', 'OK');
end $$;

-- 2. the CRM as the restored owner (RLS, the app's own functions and triggers)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated"}', true);
do $$
declare
  today date := public.kyiv_today();
  obj uuid; done_obj uuid; item uuid; cat uuid; cli uuid;
  q0 numeric; q1 numeric; q2 numeric; q3 numeric;
  max_seq bigint; p uuid; u uuid; e uuid; pay uuid; hist int; t0 timestamptz;
  res text;
begin
  -- the owner sees exactly the restored records
  if (select count(*) from public.clients) <> ${n('clients')}
     or (select count(*) from public.objects) <> ${n('objects')}
     or (select count(*) from public.usages) <> ${n('usages')}
     or (select count(*) from public.operation_history) <> ${n('operation_history')} then
    raise exception 'FAIL RLS: the owner does not see the restored records';
  end if;
  perform count(*) from public.v_operations;
  perform count(*) from public.v_object_summary;
  perform count(*) from public.v_stock_history;
  insert into rehearsal (check_name, result) values ('власник бачить усі відновлені записи; звіти (views) працюють', 'OK');

  -- the starter data is not created a second time
  if public.ensure_starter_data() then
    raise exception 'FAIL ensure_starter_data created the starter data again';
  end if;
  insert into rehearsal (check_name, result) values ('стартові довідники не створюються вдруге', 'OK');

  select id into obj from public.objects where completed_at is null and archived_at is null order by created_at limit 1;
  select id into done_obj from public.objects where completed_at is not null order by created_at limit 1;
  select id into item from public.items where archived_at is null and stock_qty >= 1 order by name limit 1;
  select id into cat from public.expense_categories where not is_hidden and not requires_title order by sort limit 1;
  select id into cli from public.clients where archived_at is null order by created_at limit 1;
  if obj is null or item is null or cat is null or cli is null then
    raise exception 'FAIL the backup has no active object / item / category / client to test with';
  end if;
  select greatest(${['purchases', 'usages', 'sale_items', 'stock_adjustments'].map((t) => `(select coalesce(max(seq), 0) from public.${t})`).join(', ')}) into max_seq;
  select stock_qty into q0 from public.items where id = item;

  -- new purchase: stock goes up, FIFO order continues after the restored records
  p := public.save_purchase(null, today, item, 10, 100, 'репетиція відновлення');
  select stock_qty into q1 from public.items where id = item;
  if q1 <> q0 + 10 then raise exception 'FAIL purchase: stock % → %', q0, q1; end if;
  if (select seq from public.purchases where id = p) <= max_seq then
    raise exception 'FAIL purchase seq % is not after the restored %', (select seq from public.purchases where id = p), max_seq;
  end if;
  insert into rehearsal (check_name, result) values ('нова закупівля: залишок +10, порядок FIFO після відновлених записів', 'OK');

  -- new usage on an active object: stock goes down with a FIFO cost
  u := public.save_usage(null, today, obj, item, 1, 'репетиція відновлення');
  select stock_qty into q2 from public.items where id = item;
  if q2 <> q1 - 1 or (select total_cost from public.usages where id = u) <= 0 then
    raise exception 'FAIL usage: stock % → %, cost %', q1, q2, (select total_cost from public.usages where id = u);
  end if;
  insert into rehearsal (check_name, result) values ('нове використання на об''єкті: залишок −1, собівартість за FIFO', 'OK');

  -- cancel it: stock comes back, the history trigger writes the cancellation
  select count(*) into hist from public.operation_history;
  perform public.cancel_usage(u, 'репетиція відновлення');
  select stock_qty into q3 from public.items where id = item;
  if q3 <> q1 or (select count(*) from public.operation_history) <= hist then
    raise exception 'FAIL cancel usage: stock %, history % → %', q3, hist, (select count(*) from public.operation_history);
  end if;
  insert into rehearsal (check_name, result) values ('скасування використання: залишок повернувся, історія записана', 'OK');

  -- new expense and payment (direct inserts, as the app does), then a change → history
  insert into public.expenses (date, amount, category_id, object_id) values (today, 50, cat, obj) returning id into e;
  insert into public.client_payments (object_id, date, amount) values (obj, today, 123.45) returning id into pay;
  select count(*) into hist from public.operation_history;
  update public.expenses set amount = 60 where id = e;
  update public.client_payments set amount = 200 where id = pay;
  if (select count(*) from public.operation_history) < hist + 2 then
    raise exception 'FAIL history: changes of the new expense / payment were not logged';
  end if;
  insert into rehearsal (check_name, result) values ('нова витрата й оплата; зміна суми пишеться в історію', 'OK');

  -- updated_at trigger is on
  select updated_at into t0 from public.clients where id = cli;
  update public.clients set notes = notes where id = cli;
  if (select updated_at from public.clients where id = cli) <= t0 then
    raise exception 'FAIL updated_at trigger is off';
  end if;
  insert into rehearsal (check_name, result) values ('час зміни запису (updated_at) оновлюється', 'OK');

  -- guards are on: nothing new on a completed object, no deleting operations
  if done_obj is not null then
    begin
      insert into public.expenses (date, amount, category_id, object_id) values (today, 1, cat, done_obj);
      raise exception 'FAIL guard: an expense was added to a completed object';
    exception when others then
      if sqlerrm like 'FAIL%' then raise; end if;
      res := sqlerrm;
    end;
    insert into rehearsal (check_name, result) values ('захист працює: витрату на завершений об''єкт не додано', res);
  end if;
  begin
    delete from public.client_payments where id = pay;
    if found then raise exception 'FAIL a payment was deleted'; end if;
    res := 'нічого не видалено';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
    res := sqlerrm;
  end;
  insert into rehearsal (check_name, result) values ('операції не видаляються', res);
end $$;
reset role;

select json_build_object('passed', 'restore_rehearsal: all checks passed', 'checks', (select json_agg(json_build_object('check', check_name, 'result', result) order by step) from rehearsal)) r;
rollback;
`

if (!process.argv.includes('--yes')) {
  console.log('Репетиція пише в базу в одній транзакції й відкочує її. Запуск: --yes')
  process.exit(0)
}
const dir = mkdtempSync(join(tmpdir(), 'maxfasad-rehearsal-'))
const path = join(dir, 'rehearsal.sql')
writeFileSync(path, sql)
const run = spawnSync('npx', ['supabase', 'db', 'query', '--linked', '--yes', '-f', path], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
  maxBuffer: 1 << 28,
})
rmSync(dir, { recursive: true, force: true })
const out = `${run.stdout ?? ''}`
const start = out.indexOf('{')
let result
try {
  result = JSON.parse(out.slice(start))
} catch {
  console.error(`✗ ${out}${run.stderr ?? ''}`)
  process.exit(1)
}
if (result.error) {
  console.error(`✗ ${result.error.message ?? JSON.stringify(result.error)}`)
  process.exit(1)
}
const r = result.rows?.[0]?.r
const report = typeof r === 'string' ? JSON.parse(r) : r
console.log(
  `Записи копії (${TABLES.reduce((s, t) => s + n(t), 0)}) відновлено під тимчасовим користувачем; перевірки:`,
)
for (const c of report.checks)
  console.log(`✓ ${c.check}${c.result === 'OK' ? '' : ` — «${c.result}»`}`)
console.log(`✓ ${report.passed}; транзакцію відкочено — у базі нічого не лишилося`)
