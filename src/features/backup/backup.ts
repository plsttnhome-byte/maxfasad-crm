import type { Tables } from '@/lib/database.types'
import { formatDate } from '@/lib/format'
import { toHryvnias, toKopecks } from '@/lib/money'
import { db } from '@/lib/supabase'
import { zipBlob, type ZipEntry } from '@/lib/zip'
import { PHOTO_BUCKET } from '../photos/api'

/**
 * Резервна копія — один ZIP: data.json (усі записи власника з 20 таблиць), photos/… (фото
 * об'єктів з тими самими шляхами, що в сховищі) і ПРОЧИТАЙ.txt. Відновлення —
 * scripts/restore-backup.mjs (docs/BACKUP.md).
 */

/** Таблиці в порядку відновлення: спершу ті, на які посилаються інші. */
export const BACKUP_TABLES = [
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
] as const

export type BackupTable = (typeof BACKUP_TABLES)[number]
type Row = Record<string, unknown>

export const BACKUP_FORMAT = 'maxfasad-crm-backup'
export const BACKUP_VERSION = 1
/** Нагадувати про копію, якщо остання старша за стільки днів. */
export const BACKUP_INTERVAL_DAYS = 7

export interface BackupTotals {
  /** Нескасовані оплати клієнтів, грн. */
  payments: string
  /** Нескасовані витрати, грн. */
  expenses: string
  /** Нескасовані закупівлі, грн. */
  purchases: string
  /** Отримано за нескасовані продажі, грн. */
  sales_received: string
  /** Вартість складу (сума items.stock_value), грн. */
  stock_value: string
  /** Сума final_profit завершених об'єктів, грн. */
  completed_profit: string
}

export interface BackupData {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  created_at: string
  /** Найновіша міграція версії CRM, що зробила копію — відновлювати в базу з тими самими міграціями. */
  latest_migration: string
  owner_id: string
  counts: Record<BackupTable, number>
  totals: BackupTotals
  photos: { storage_path: string; file: string; size: number }[]
  tables: Record<BackupTable, Row[]>
}

const active = (rows: Row[]) => rows.filter((r) => r.cancelled_at === null)
const sum = (rows: Row[], column: string) =>
  toHryvnias(rows.reduce((total, r) => total + toKopecks(r[column] as number | null), 0))

/** Головні суми для звірки після відновлення (рахуються з тих самих записів, що й у копії). */
export function backupTotals(tables: Record<BackupTable, Row[]>): BackupTotals {
  return {
    payments: sum(active(tables.client_payments), 'amount'),
    expenses: sum(active(tables.expenses), 'amount'),
    purchases: sum(active(tables.purchases), 'total'),
    sales_received: sum(active(tables.sales), 'amount_received'),
    stock_value: sum(tables.items, 'stock_value'),
    completed_profit: sum(
      tables.objects.filter((o) => o.completed_at !== null),
      'final_profit',
    ),
  }
}

/** Шлях фото всередині архіву. */
export const photoFile = (storagePath: string) => `photos/${storagePath}`

export const backupFileName = (date: string) => `maxfasad-копія-${date}.zip`

export function readmeText(data: BackupData): string {
  const c = data.counts
  return [
    'Резервна копія MaxFasad CRM',
    '',
    `Зроблено: ${formatDate(data.created_at.slice(0, 10))} (${data.created_at})`,
    `Версія бази: ${data.latest_migration}`,
    '',
    `Клієнтів: ${c.clients}, об'єктів: ${c.objects}, товарів: ${c.items}.`,
    `Оплат: ${c.client_payments}, витрат: ${c.expenses}, закупівель: ${c.purchases}, ` +
      `використань: ${c.usages}, продажів: ${c.sales}, списань: ${c.stock_adjustments}.`,
    `Фото: ${data.photos.length}.`,
    '',
    'Що всередині:',
    '- data.json — усі записи CRM (зокрема скасовані й історія змін);',
    "- photos/ — фото об'єктів;",
    '- цей файл.',
    '',
    "Зберігайте файл у надійному місці (диск комп'ютера, хмара). Не змінюйте його вміст.",
    'Відновлення робить розробник за інструкцією docs/BACKUP.md: потрібні цей файл і версія',
    'коду CRM з тими самими міграціями (див. «Версія бази»).',
    '',
  ].join('\r\n')
}

/** Чи пора нагадати про копію: дні від останньої (null — копії ще не було). */
export function backupReminder(
  lastBackupAt: string | null,
  settingsCreatedAt: string,
  now: Date = new Date(),
): { due: boolean; days: number | null } {
  const day = 24 * 60 * 60 * 1000
  if (lastBackupAt === null) {
    // перший тиждень після початку роботи не нагадуємо — даних ще мало
    const sinceStart = Math.floor((now.getTime() - Date.parse(settingsCreatedAt)) / day)
    return { due: sinceStart >= BACKUP_INTERVAL_DAYS, days: null }
  }
  const days = Math.floor((now.getTime() - Date.parse(lastBackupAt)) / day)
  return { due: days >= BACKUP_INTERVAL_DAYS, days }
}

const PAGE = 1000

async function fetchAll(table: BackupTable): Promise<Row[]> {
  const key = table === 'app_settings' ? 'owner_id' : 'id'
  const rows: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db()
      .from(table)
      .select('*')
      .order(key)
      .range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...(data as Row[]))
    if (data.length < PAGE) return rows
  }
}

export type BackupProgress =
  | { step: 'data'; done: number; total: number }
  | { step: 'photos'; done: number; total: number }
  | { step: 'zip' }

/** Збирає копію: усі таблиці, потім фото по одному. Помилка будь-якого фото — копії немає. */
export async function createBackup(
  onProgress: (p: BackupProgress) => void = () => {},
  now: Date = new Date(),
): Promise<{ blob: Blob; name: string; data: BackupData }> {
  const { data: auth } = await db().auth.getUser()
  const ownerId = auth.user?.id
  if (!ownerId) throw new Error('Потрібно увійти')

  const tables = {} as Record<BackupTable, Row[]>
  for (const [i, table] of BACKUP_TABLES.entries()) {
    onProgress({ step: 'data', done: i, total: BACKUP_TABLES.length })
    tables[table] = await fetchAll(table)
  }

  const photoRows = tables.object_photos as unknown as Tables<'object_photos'>[]
  const entries: ZipEntry[] = []
  const photos: BackupData['photos'] = []
  for (const [i, photo] of photoRows.entries()) {
    onProgress({ step: 'photos', done: i, total: photoRows.length })
    const { data: file, error } = await db().storage.from(PHOTO_BUCKET).download(photo.storage_path)
    if (error || !file)
      throw new Error(`Не вдалося завантажити фото ${i + 1} з ${photoRows.length}`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    entries.push({ name: photoFile(photo.storage_path), data: bytes, date: now })
    photos.push({
      storage_path: photo.storage_path,
      file: photoFile(photo.storage_path),
      size: bytes.length,
    })
  }

  onProgress({ step: 'zip' })
  const counts = Object.fromEntries(BACKUP_TABLES.map((t) => [t, tables[t].length])) as Record<
    BackupTable,
    number
  >
  const data: BackupData = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    created_at: now.toISOString(),
    latest_migration: __LATEST_MIGRATION__,
    owner_id: ownerId,
    counts,
    totals: backupTotals(tables),
    photos,
    tables,
  }
  const encoder = new TextEncoder()
  const blob = zipBlob([
    { name: 'data.json', data: encoder.encode(JSON.stringify(data, null, 1)), date: now },
    { name: 'ПРОЧИТАЙ.txt', data: encoder.encode(readmeText(data)), date: now },
    ...entries,
  ])
  const kyivDate = now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })
  return { blob, name: backupFileName(kyivDate), data }
}

/** Зберегти файл засобами браузера. */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
