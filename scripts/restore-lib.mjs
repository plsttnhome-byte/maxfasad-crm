// Shared by scripts/restore-backup.mjs (the real restore) and scripts/restore-rehearsal.mjs (the same
// SQL, rolled back, on a database that already has data). Errors are thrown as RestoreError.
import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const FORMAT = 'maxfasad-crm-backup'
export const VERSION = 1
export const BUCKET = 'object-photos'
// restore order: referenced tables first (same as src/features/backup/backup.ts)
export const TABLES = [
  'app_settings',
  'units',
  'object_statuses',
  'expense_categories',
  'clients',
  'objects',
  'items',
  'estimate_lines',
  'client_payments',
  'expenses',
  'purchases',
  'usages',
  'sales',
  'sale_items',
  'stock_adjustments',
  'stock_layers',
  'stock_allocations',
  'stock_revaluations',
  'object_photos',
  'operation_history',
]
// tables whose `seq` comes from public.stock_seq (FIFO order; layers copy the purchase's seq)
export const SEQ_TABLES = ['purchases', 'usages', 'sale_items', 'stock_adjustments', 'stock_layers']

export class RestoreError extends Error {}
const fail = (msg) => {
  throw new RestoreError(msg)
}

export const kop = (v) => Math.round(Number(v ?? 0) * 100)
export const money = (k) =>
  `${k < 0 ? '-' : ''}${Math.floor(Math.abs(k) / 100)}.${String(Math.abs(k) % 100).padStart(2, '0')}`
export const md5 = (b) => createHash('md5').update(b).digest('hex')
export const sqlText = (s) => `'${String(s).replaceAll("'", "''")}'`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// ---------- ZIP (stored entries, like src/lib/zip.ts) ----------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(b) {
  let c = 0xffffffff
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
export function unzip(file) {
  const zip = readFileSync(file)
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) fail('Це не ZIP-файл')
  const count = zip.readUInt16LE(eocd + 10)
  let p = zip.readUInt32LE(eocd + 16)
  const files = new Map()
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) fail('Пошкоджений ZIP: зміст архіву не читається')
    const method = zip.readUInt16LE(p + 10)
    const crc = zip.readUInt32LE(p + 16)
    const size = zip.readUInt32LE(p + 20)
    const nameLen = zip.readUInt16LE(p + 28)
    const extra = zip.readUInt16LE(p + 30)
    const comment = zip.readUInt16LE(p + 32)
    const local = zip.readUInt32LE(p + 42)
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    if (method !== 0) fail(`Файл «${name}» стиснений — це не копія з CRM (архів переупакували?)`)
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + size)
    if (crc32(data) !== crc) fail(`Пошкоджений файл «${name}» (контрольна сума не збігається)`)
    files.set(name, data)
    p += 46 + nameLen + extra + comment
  }
  return files
}

// ---------- the backup ----------
export function totalsOf(t) {
  const active = (r) => r.cancelled_at === null
  const sum = (rows, col, f = () => true) =>
    money(rows.filter(f).reduce((s, r) => s + kop(r[col]), 0))
  return {
    payments: sum(t.client_payments, 'amount', active),
    expenses: sum(t.expenses, 'amount', active),
    purchases: sum(t.purchases, 'total', active),
    sales_received: sum(t.sales, 'amount_received', active),
    stock_value: sum(t.items, 'stock_value'),
    completed_profit: sum(t.objects, 'final_profit', (o) => o.completed_at !== null),
  }
}

/** Reads and checks a backup ZIP completely; returns { data, photos: [{ path, bytes }] }. */
export function load(file) {
  if (!file) fail('Вкажіть файл копії: node scripts/restore-backup.mjs <команда> <копія.zip>')
  const files = unzip(file)
  const raw = files.get('data.json')
  if (!raw) fail('У копії немає data.json')
  const data = JSON.parse(raw.toString('utf8'))
  if (data.format !== FORMAT || data.version !== VERSION)
    fail(`Невідомий формат копії: ${data.format} v${data.version}`)
  if (!UUID.test(data.owner_id ?? '')) fail('У копії немає власника (owner_id)')
  for (const t of TABLES) {
    if (!Array.isArray(data.tables[t])) fail(`У копії немає таблиці ${t}`)
    if (data.tables[t].length !== data.counts[t])
      fail(`Таблиця ${t}: записів ${data.tables[t].length}, а в лічильнику ${data.counts[t]}`)
    if (data.tables[t].some((r) => r.owner_id !== data.owner_id))
      fail(`Таблиця ${t}: є записи іншого власника`)
  }
  const totals = totalsOf(data.tables)
  for (const [k, v] of Object.entries(totals))
    if (kop(v) !== kop(data.totals[k]))
      fail(`Підсумок ${k}: з записів ${v}, у копії ${data.totals[k]}`)
  const photos = data.tables.object_photos.map((p) => {
    const entry = data.photos.find((x) => x.storage_path === p.storage_path)
    const bytes = entry && files.get(entry.file)
    if (!bytes) fail(`Немає файла фото ${p.storage_path}`)
    if (bytes.length !== entry.size)
      fail(`Фото ${p.storage_path}: розмір ${bytes.length}, у копії ${entry.size}`)
    return { path: p.storage_path, bytes }
  })
  return { data, photos }
}

/** The backup's records moved to another owner: every occurrence of the old owner id (owner_id
 *  columns, photo paths, history snapshots) is replaced; ids are uuids, so nothing else matches. */
export function forOwner(data, owner) {
  return JSON.parse(JSON.stringify(data.tables).replaceAll(data.owner_id, owner))
}

/** Columns present in the backup rows of one table (union of keys, first-seen order). */
export function backupColumns(rows) {
  const cols = new Set()
  for (const r of rows) for (const k of Object.keys(r)) cols.add(k)
  return [...cols]
}

// ---------- version compatibility ----------
/** Migrations of this code: [{ version, name, sql }] in order. */
export function localMigrations(dir) {
  return readdirSync(dir)
    .filter((f) => /^\d{14}_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({
      version: f.slice(0, 14),
      name: f.slice(15, -4),
      sql: readFileSync(join(dir, f), 'utf8'),
    }))
}

/**
 * Data-changing statements a migration RUNS (update / insert / delete on public tables), outside
 * function bodies: a function only defines what the app does later, a DO block or a plain
 * statement changes the records at migration time. Comments are ignored.
 */
export function dataChanges(sql) {
  const code = sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    // bodies of functions created by the migration (as $tag$ … $tag$) are not run now
    .replace(
      /(create\s+(?:or\s+replace\s+)?function[\s\S]*?\bas\s+)(\$[A-Za-z_]*\$)[\s\S]*?\2/gi,
      '$1<function body>',
    )
  // direct statements, calls of the app's functions (e.g. recost_item in a DO block), dynamic SQL
  // and column type changes — all may change records while the migration runs (when unsure — refuse)
  const found = code.match(
    /\b(update\s+public\.\w+|insert\s+into\s+public\.\w+|delete\s+from\s+public\.\w+|truncate\s+(?:table\s+)?public\.\w+|(?:perform|select)\s+public\.\w+\s*\(|execute\s+(?:format\s*\(|'|\$)|alter\s+column\s+\w+\s+(?:set\s+data\s+)?type\b)/gi,
  )
  return [
    ...new Set(
      (found ?? []).map((x) =>
        x
          .replace(/\s+/g, ' ')
          .replace(/\s*\($/, '()')
          .toLowerCase(),
      ),
    ),
  ]
}

/**
 * Can a backup made by version `backupMigration` («<14 digits>_<name>») be restored into a database
 * whose applied migrations are `applied` ([{ version, name }]) and table columns `columns`
 * ({ table: [{ column, nullable, hasDefault }] }), with this code's `local` migrations?
 * Returns { ok, reasons: [text], newer: [migration names applied after the backup] }.
 *
 * Allowed: the same version, or a NEWER database when every migration after the backup changes only
 * the structure (no data statements) and every column of the backup exists in the database, while
 * every new column can be left empty or has a default. Everything else is refused.
 */
export function checkCompatibility({ backupMigration, backupTables, local, applied, columns }) {
  const reasons = []
  const version = String(backupMigration ?? '').slice(0, 14)
  const name = String(backupMigration ?? '').slice(15)
  const key = (m) => `${m.version}_${m.name}`
  const localKeys = local.map(key)
  const appliedKeys = applied.map(key)
  const appliedMax = applied.at(-1)?.version ?? ''

  if (!/^\d{14}$/.test(version)) {
    return {
      ok: false,
      reasons: ['У копії не вказано версію бази — відновлення неможливе'],
      newer: [],
    }
  }
  if (version > appliedMax) {
    reasons.push(
      `Копія зроблена новішою версією CRM (${backupMigration}), ніж база проєкту (${appliedMax || 'міграцій немає'}). ` +
        'Застосуйте до проєкту міграції тієї версії коду, з якою зроблено копію, або новішої.',
    )
  }
  const inLocal = local.find((m) => m.version === version)
  if (!inLocal || inLocal.name !== name) {
    reasons.push(
      `Версії бази з копії (${backupMigration}) немає серед міграцій цього коду — візьміть код CRM, ` +
        'у якому є ця міграція.',
    )
  }
  // the database must be exactly this code's history — no missing, no unknown, same names
  const missing = localKeys.filter((k) => !appliedKeys.includes(k))
  const unknown = appliedKeys.filter((k) => !localKeys.includes(k))
  if (missing.length)
    reasons.push(`У базі не застосовано міграції цього коду: ${missing.join(', ')}.`)
  if (unknown.length)
    reasons.push(`У базі є міграції, яких немає в цьому коді: ${unknown.join(', ')}.`)
  if (reasons.length) return { ok: false, reasons, newer: [] }

  // migrations after the backup: they must not change data (they never ran on the backup's records)
  const newer = local.filter((m) => m.version > version)
  for (const m of newer) {
    const changes = dataChanges(m.sql)
    if (changes.length)
      reasons.push(
        `Міграція ${key(m)} новіша за копію й змінює дані (${changes.join('; ')}) — для записів ` +
          'копії вона не виконувалась. Відновіть у базу версії копії, потім застосуйте решту міграцій.',
      )
  }
  // structure: every column of the backup exists; every other column may stay empty or has a default
  for (const [table, rows] of Object.entries(backupTables)) {
    const target = columns[table]
    if (!target) {
      reasons.push(`У базі немає таблиці ${table}, яка є в копії.`)
      continue
    }
    if (!rows.length) continue
    const have = backupColumns(rows)
    const names = new Set(target.map((c) => c.column))
    for (const c of have)
      if (!names.has(c))
        reasons.push(`Колонки ${table}.${c} з копії немає в базі — її дані загубились би.`)
    for (const c of target)
      if (!have.includes(c.column) && !c.nullable && !c.hasDefault)
        reasons.push(
          `Нова колонка ${table}.${c.column} обов'язкова й не має значення за замовчуванням — у копії її немає.`,
        )
  }
  return { ok: reasons.length === 0, reasons, newer: newer.map(key) }
}

// ---------- SQL ----------
const where = (owner) => (owner ? `owner_id = '${owner}'` : 'true')
export const countsSql = (owner) =>
  `json_build_object(${TABLES.map((t) => `'${t}', (select count(*) from public.${t} where ${where(owner)})`).join(', ')})`
export const totalsSql = (owner) => `json_build_object(
  'payments', (select coalesce(sum(amount), 0)::numeric(14,2)::text from public.client_payments where cancelled_at is null and ${where(owner)}),
  'expenses', (select coalesce(sum(amount), 0)::numeric(14,2)::text from public.expenses where cancelled_at is null and ${where(owner)}),
  'purchases', (select coalesce(sum(total), 0)::numeric(14,2)::text from public.purchases where cancelled_at is null and ${where(owner)}),
  'sales_received', (select coalesce(sum(amount_received), 0)::numeric(14,2)::text from public.sales where cancelled_at is null and ${where(owner)}),
  'stock_value', (select coalesce(sum(stock_value), 0)::numeric(14,2)::text from public.items where ${where(owner)}),
  'completed_profit', (select coalesce(sum(final_profit), 0)::numeric(14,2)::text from public.objects where completed_at is not null and ${where(owner)}))`

/**
 * The restore itself, WITHOUT begin/commit (the caller wraps it): triggers of the 20 tables off,
 * inserts, triggers back on, stock_seq moved past every restored seq (never backwards), and a
 * check that raises — rolling everything back — unless records, totals and triggers are right.
 */
export function restoreBodySql({ tables, owner, expected }) {
  const tag = `r${randomBytes(6).toString('hex')}`
  const list = TABLES.map((t) => `'public.${t}'::regclass`).join(', ')
  return [
    // guards, history and updated_at triggers stay off for these inserts only; foreign keys and
    // unique constraints are not user triggers and stay on
    ...TABLES.map((t) => `alter table public.${t} disable trigger user;`),
    // only the columns the backup has: a column added by a newer migration gets its own default
    ...TABLES.filter((t) => tables[t].length).map((t) => {
      const cols = backupColumns(tables[t])
        .map((c) => `"${c.replaceAll('"', '""')}"`)
        .join(', ')
      return `insert into public.${t} (${cols}) select ${cols} from jsonb_populate_recordset(null::public.${t}, $${tag}$${JSON.stringify(tables[t])}$${tag}$::jsonb);`
    }),
    ...TABLES.map((t) => `alter table public.${t} enable trigger user;`),
    `select setval('public.stock_seq', greatest((select last_value from public.stock_seq), ${SEQ_TABLES.map((t) => `(select coalesce(max(seq), 0) from public.${t})`).join(', ')}));`,
    `do $check$
declare
  want jsonb := $${tag}$${JSON.stringify(expected)}$${tag}$::jsonb;
  got jsonb := jsonb_build_object('counts', ${countsSql(owner)}::jsonb, 'totals', ${totalsSql(owner)}::jsonb);
  k text;
  off text;
begin
  for k in select jsonb_object_keys(want->'counts') loop
    if (got->'counts'->>k)::bigint <> (want->'counts'->>k)::bigint then
      raise exception 'RESTORE CHECK % records: % instead of %', k, got->'counts'->>k, want->'counts'->>k;
    end if;
  end loop;
  for k in select jsonb_object_keys(want->'totals') loop
    if (got->'totals'->>k)::numeric <> (want->'totals'->>k)::numeric then
      raise exception 'RESTORE CHECK % total: % instead of %', k, got->'totals'->>k, want->'totals'->>k;
    end if;
  end loop;
  select string_agg(t.tgrelid::regclass || '.' || t.tgname, ', ') into off
    from pg_trigger t where t.tgrelid in (${list}) and not t.tgisinternal and t.tgenabled <> 'O';
  if off is not null then
    raise exception 'RESTORE CHECK triggers still disabled: %', off;
  end if;
  if (select last_value from public.stock_seq) < greatest(${SEQ_TABLES.map((t) => `(select coalesce(max(seq), 0) from public.${t})`).join(', ')}) then
    raise exception 'RESTORE CHECK stock_seq is behind the restored records';
  end if;
end $check$;`,
  ].join('\n')
}
