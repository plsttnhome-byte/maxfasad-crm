// Restore a MaxFasad CRM backup (ZIP from Settings → «Резервна копія») into an EMPTY Supabase project.
// No dependencies, no Docker, no service_role. Full instructions: docs/BACKUP.md.
//
//   node scripts/restore-backup.mjs check  <backup.zip>
//       Offline: ZIP checksums, format, record counts, totals, photos. Touches no database.
//   node scripts/restore-backup.mjs data   <backup.zip> --email <owner email> --confirm <project ref>
//       Records of all 20 tables, in ONE transaction, into the project the Supabase CLI is linked to.
//       Refuses a project that already has CRM data or a different database version.
//   node scripts/restore-backup.mjs photos <backup.zip> --url <https://<ref>.supabase.co> --key <publishable key> --email <owner email>
//       Uploads the photos as the owner (password typed in the terminal, never stored). Re-run safe.
//   node scripts/restore-backup.mjs verify <backup.zip>
//       Read-only: records, totals and photo files of the linked project against the backup.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BUCKET,
  checkCompatibility,
  countsSql,
  forOwner,
  kop,
  load,
  localMigrations,
  md5,
  RestoreError,
  restoreBodySql,
  sqlText,
  TABLES,
  totalsSql,
} from './restore-lib.mjs'

// ---------- small helpers ----------
const fail = (msg) => {
  console.error(`\n✗ ${msg}`)
  process.exit(1)
}
const ok = (msg) => console.log(`✓ ${msg}`)
function option(name) {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : undefined
}
function summary({ data, photos, convertedFrom }) {
  const c = data.counts
  console.log(`Копія від ${data.created_at}, версія бази ${data.latest_migration}`)
  if (convertedFrom)
    console.log(
      `Формат копії перетворено з ${convertedFrom} (націнка на об'єкт → націнка на кожен матеріал), суми ті самі`,
    )
  console.log(
    `Клієнтів ${c.clients}, об'єктів ${c.objects}, товарів ${c.items}; оплат ${c.client_payments}, витрат ${c.expenses}, закупівель ${c.purchases}, використань ${c.usages}, продажів ${c.sales}, списань ${c.stock_adjustments}; фото ${photos.length}`,
  )
  console.log(
    `Суми: оплати ${data.totals.payments}, витрати ${data.totals.expenses}, закупівлі ${data.totals.purchases}, отримано за продажі ${data.totals.sales_received}, склад ${data.totals.stock_value}, прибуток завершених ${data.totals.completed_profit}`,
  )
}

// ---------- Supabase CLI (linked project) ----------
function linkedProject() {
  try {
    return JSON.parse(readFileSync(join('supabase', '.temp', 'linked-project.json'), 'utf8'))
  } catch {
    fail("Supabase CLI не прив'язаний до проєкту: npx supabase link --project-ref <ref>")
  }
}
function query(sql, { write = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'maxfasad-restore-'))
  const file = join(dir, 'q.sql')
  writeFileSync(file, sql)
  const args = [
    'supabase',
    'db',
    'query',
    '--linked',
    ...(write ? ['--yes'] : ['--read-only']),
    '-f',
    file,
  ]
  const run = spawnSync('npx', args, {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 1 << 28,
  })
  rmSync(dir, { recursive: true, force: true })
  const out = run.stdout ?? ''
  const start = out.indexOf('{')
  let json
  try {
    json = JSON.parse(out.slice(start))
  } catch {
    fail(`Помилка запиту до бази:\n${out}${run.stderr ?? ''}`)
  }
  if (json.error) fail(`Помилка бази: ${json.error.message ?? JSON.stringify(json.error)}`)
  const r = json.rows?.[0]?.r
  return typeof r === 'string' ? JSON.parse(r) : r
}

// ---------- data ----------
function restoreData(backup) {
  const email = option('email')
  const confirm = option('confirm')
  const project = linkedProject()
  console.log(`\nПроєкт, у який піде відновлення: ${project.name} (${project.ref})`)
  if (!email) fail('Вкажіть пошту власника в новому проєкті: --email <пошта>')
  if (confirm !== project.ref) fail(`Для підтвердження додайте --confirm ${project.ref}`)

  const target = query(`select json_build_object(
    'applied', (select coalesce(json_agg(json_build_object('version', version, 'name', name) order by version), '[]')
      from supabase_migrations.schema_migrations),
    'columns', (select json_object_agg(table_name, cols) from (
      select table_name, json_agg(json_build_object('column', column_name, 'nullable', is_nullable = 'YES',
        'hasDefault', column_default is not null or is_identity = 'YES') order by ordinal_position) cols
      from information_schema.columns
      where table_schema = 'public' and table_name in (${TABLES.map(sqlText).join(', ')})
      group by table_name) c),
    'owner', (select id from auth.users where lower(email) = lower(${sqlText(email)})),
    'users', (select count(*) from auth.users),
    'counts', ${countsSql()}) r`)
  const rows = Object.values(target.counts).reduce((s, n) => s + Number(n), 0)
  if (rows > 0)
    fail(
      `У проєкті вже є дані CRM (${rows} записів) — відновлення лише в порожній проєкт. Нічого не змінено.`,
    )
  const compat = checkCompatibility({
    backupMigration: backup.data.latest_migration,
    backupTables: backup.data.tables,
    local: localMigrations(join('supabase', 'migrations')),
    applied: target.applied,
    columns: target.columns ?? {},
  })
  if (!compat.ok)
    fail(
      `Копію не можна відновити в цю базу:\n  - ${compat.reasons.join('\n  - ')}\nНічого не змінено.`,
    )
  ok(
    compat.newer.length
      ? `база новіша за копію на ${compat.newer.length} міграц.: ${compat.newer.join(', ')} — сумісні (лише структура, усі колонки копії є)`
      : `версія бази така сама, як у копії (${backup.data.latest_migration})`,
  )
  if (!target.owner)
    fail(
      `У проєкті немає користувача ${email} — створіть його (docs/BACKUP.md, крок 4). Нічого не змінено.`,
    )
  ok('проєкт порожній, власник знайдений')

  const tables = forOwner(backup.data, target.owner)
  const expected = { counts: backup.data.counts, totals: backup.data.totals }
  const sql = [
    'begin;',
    restoreBodySql({ tables, owner: target.owner, expected }),
    'commit;',
    `select json_build_object('counts', ${countsSql()}, 'totals', ${totalsSql()}) r;`,
  ].join('\n')

  const total = TABLES.reduce((s, t) => s + tables[t].length, 0)
  if (process.argv.includes('--dry-run')) {
    // every check above ran (read-only); stop before the only writing query
    const out = join(tmpdir(), `maxfasad-restore-${project.ref}.sql`)
    writeFileSync(out, sql)
    ok(`пробний запуск: перевірки пройдено, у базу нічого не записано`)
    console.log(
      `Буде записано ${total} записів однією транзакцією (${(sql.length / 1024 / 1024).toFixed(2)} МБ SQL):`,
    )
    for (const t of TABLES) console.log(`  ${t}: ${tables[t].length}`)
    console.log(`SQL для перегляду: ${out}`)
    return
  }
  console.log(`Записую ${total} записів однією транзакцією…`)
  const result = query(sql, { write: true })
  for (const t of TABLES)
    if (Number(result.counts[t]) !== backup.data.counts[t])
      fail(`Після запису ${t}: ${result.counts[t]} замість ${backup.data.counts[t]}`)
  ok('записи відновлено: кількість у всіх 20 таблицях і суми збігаються з копією')
  console.log('Далі — фото: node scripts/restore-backup.mjs photos … (docs/BACKUP.md, крок 6)')
}

// ---------- photos ----------
// the password is never shown: every typed character prints «*» so it is clear that typing works
function askHidden(prompt) {
  return new Promise((resolve) => {
    const input = process.stdin
    process.stdout.write(prompt)
    let value = ''
    const done = (result) => {
      input.removeListener('data', onData)
      if (input.isTTY) input.setRawMode(false)
      input.pause()
      process.stdout.write('\n')
      resolve(result)
    }
    const onData = (chunk) => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\r' || ch === '\n') return done(value)
        if (ch === '\u0003') {
          process.stdout.write('\n')
          process.exit(130) // Ctrl+C
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = value.slice(0, -1)
            process.stdout.write('\b \b')
          }
        } else if (ch >= ' ') {
          value += ch
          process.stdout.write('*')
        }
      }
    }
    if (input.isTTY) input.setRawMode(true)
    input.resume()
    input.on('data', onData)
  })
}
async function restorePhotos(backup) {
  const url = option('url')?.replace(/\/+$/, '')
  const key = option('key')
  const email = option('email')
  if (!url || !key || !email)
    fail(
      'Потрібні --url https://<ref>.supabase.co --key <publishable key> --email <пошта власника>',
    )
  if (key.startsWith('sb_secret_') || key.includes('service_role'))
    fail('Потрібен publishable (anon) ключ, не секретний')
  const password = await askHidden(`Пароль ${email} (не показується й ніде не зберігається): `)
  if (/[а-яіїєґё]/i.test(password))
    console.log('! У паролі є кириличні літери — можливо, увімкнена українська розкладка.')
  const login = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!login.ok) fail(`Вхід не вдався (${login.status}): перевірте пошту й пароль`)
  const { access_token: token, user } = await login.json()
  const auth = { apikey: key, Authorization: `Bearer ${token}` }
  ok(`увійшли як ${email}`)

  // photo paths in the backup start with the OLD owner id; in the new project — with this user's id
  const photos = backup.photos.map((p) => ({
    ...p,
    path: p.path.replace(backup.data.owner_id, user.id),
  }))
  let uploaded = 0
  let present = 0
  for (const [i, p] of photos.entries()) {
    const target = `${url}/storage/v1/object/${BUCKET}/${p.path.split('/').map(encodeURIComponent).join('/')}`
    const existing = await fetch(`${url}/storage/v1/object/authenticated/${BUCKET}/${p.path}`, {
      headers: auth,
    })
    if (existing.ok) {
      const bytes = Buffer.from(await existing.arrayBuffer())
      if (md5(bytes) !== md5(p.bytes))
        fail(`Фото ${p.path} уже є, але відрізняється від копії — перевірте вручну`)
      present++
      continue
    }
    const put = await fetch(target, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
      body: p.bytes,
    })
    if (!put.ok)
      fail(`Фото ${i + 1} з ${photos.length} не завантажено (${put.status}): ${await put.text()}`)
    uploaded++
    process.stdout.write(`\rФото ${i + 1} з ${photos.length}`)
  }
  if (photos.length) process.stdout.write('\n')
  ok(`фото: завантажено ${uploaded}, уже були ${present}, усього ${photos.length}`)

  // read every photo back and compare with the backup
  for (const p of photos) {
    const back = await fetch(`${url}/storage/v1/object/authenticated/${BUCKET}/${p.path}`, {
      headers: auth,
    })
    if (!back.ok) fail(`Фото ${p.path} не читається після завантаження (${back.status})`)
    if (md5(Buffer.from(await back.arrayBuffer())) !== md5(p.bytes))
      fail(`Фото ${p.path} відрізняється від копії`)
  }
  ok(`усі ${photos.length} фото прочитано назад — збігаються з копією байт у байт`)
}

// ---------- verify ----------
function verify(backup) {
  const project = linkedProject()
  console.log(`\nПеревіряю проєкт ${project.name} (${project.ref}) — лише читання`)
  const idTables = TABLES.filter((t) => t !== 'app_settings')
  const r = query(`select json_build_object('counts', ${countsSql()}, 'totals', ${totalsSql()},
    'ids', json_build_object(${idTables.map((t) => `'${t}', (select md5(coalesce(string_agg(id::text, ',' order by id), '')) from public.${t})`).join(', ')}),
    'photos', (select coalesce(json_agg(json_build_object('path', p.storage_path, 'size', (s.metadata->>'size')::bigint,
       'etag', trim(both '"' from s.metadata->>'eTag'))), '[]') from public.object_photos p
       left join storage.objects s on s.bucket_id = '${BUCKET}' and s.name = p.storage_path)) r`)
  let bad = 0
  for (const t of TABLES) {
    const same = Number(r.counts[t]) === backup.data.counts[t]
    if (!same) bad++
    console.log(`${same ? '✓' : '✗'} ${t}: ${r.counts[t]} (у копії ${backup.data.counts[t]})`)
  }
  // the same records, not just the same number: fingerprint of all ids per table
  for (const t of idTables) {
    const local = md5(
      backup.data.tables[t]
        .map((x) => x.id)
        .sort()
        .join(','),
    )
    const same = r.ids[t] === local
    if (!same) bad++
    if (!same) console.log(`✗ ${t}: інші записи (id не збігаються)`)
  }
  if (!bad) console.log(`✓ id записів у ${idTables.length} таблицях — ті самі, що в копії`)
  for (const [k, v] of Object.entries(backup.data.totals)) {
    const same = kop(r.totals[k]) === kop(v)
    if (!same) bad++
    console.log(`${same ? '✓' : '✗'} сума ${k}: ${r.totals[k]} (у копії ${v})`)
  }
  const byName = (path) =>
    backup.photos.find(
      (p) => p.path.split('/').slice(1).join('/') === path.split('/').slice(1).join('/'),
    )
  for (const p of r.photos) {
    const b = byName(p.path)
    const same = b && p.size === b.bytes.length && p.etag === md5(b.bytes)
    if (!same) bad++
    console.log(
      `${same ? '✓' : '✗'} фото ${p.path.split('/').at(-1)}: ${p.size ?? 'немає файла'} Б${same ? ', MD5 як у копії' : ''}`,
    )
  }
  if (bad) fail(`Розбіжностей: ${bad}`)
  ok('усе збігається з копією')
}

// ---------- main ----------
const [command, file] = process.argv.slice(2)
const commands = { check: true, data: true, photos: true, verify: true }
if (!commands[command]) {
  console.log('Команди: check | data | photos | verify — див. docs/BACKUP.md')
  process.exit(command ? 1 : 0)
}
let backup
try {
  backup = load(file)
} catch (error) {
  if (error instanceof RestoreError) fail(error.message)
  throw error
}
summary(backup)
ok('архів цілий: контрольні суми, кількість записів, суми й фото збігаються всередині копії')
if (command === 'data') restoreData(backup)
if (command === 'photos') await restorePhotos(backup)
if (command === 'verify') verify(backup)
