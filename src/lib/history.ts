import type { Tables } from '@/lib/database.types'

/**
 * Історія змін для карток операцій: записи operation_history одного збереження стають ОДНІЄЮ
 * подією («Змінено кількість і дату» + автоматичний перерахунок собівартості).
 *
 * Мітки «одного збереження» в базі немає (changed_at — момент запису, updated_at у знімки не
 * входить), тому записи об'єднуються лише за трьома умовами водночас:
 * 1. ланцюжок знімків: «до» нового запису точно дорівнює «після» попереднього запису того самого
 *    рядка в цій події — між ними цей рядок ніхто інший не змінював;
 * 2. запис іде одразу за попереднім (в історії цієї картки між ними нічого немає) і не пізніше
 *    ніж через 1 с від початку події (одне збереження — десятки мілісекунд; нове збереження
 *    вимагає нового натискання, повторне натискання заблоковане);
 * 3. автоматичний перерахунок (source = recost) приєднується до зміни, а не навпаки: нова зміна
 *    чи скасування Максом завжди починають нову подію, якщо перед ними був лише перерахунок.
 * Жодне значення не губиться: для кожного поля — найперше «було» і останнє «стало»; поле, що
 * повернулося до початкового значення, не показується (зміни не було).
 */

export type HistoryRow = Tables<'operation_history'>
type Values = Record<string, unknown>

export type HistoryChange = {
  field: string
  label: string
  before: unknown
  after: unknown
  /** Змінено перерахунком, а не Максом. */
  recost: boolean
}

/** Зміни одного рядка бази в межах події (у продажу — заголовок або рядок товару). */
export type HistoryPart = {
  key: string
  /** Останній запис історії цього рядка в події — для підпису й опису значень. */
  row: HistoryRow
  changes: HistoryChange[]
  cancelled: boolean
  /**
   * Повний стан рядка до події — збережений стан після попереднього збереження (достовірний).
   */
  before: Values
  /**
   * Повний стан рядка після події, лише якщо він остаточний: подія закінчилась перерахунком або
   * скасуванням, або після зміни Максом перерахунок нічого не змінив (наступний запис цього рядка —
   * не перерахунок). Якщо перерахунок того самого збереження потрапив в окрему подію — null:
   * у зміні Максом ще стара сума, і похідні числа з неї (ціна одиниці) були б хибними.
   */
  after: Values | null
}

export type HistoryEvent = {
  id: string
  /** Момент першої зміни події. */
  at: string
  kind: 'edit' | 'recost' | 'cancel'
  parts: HistoryPart[]
  /** Поля, які змінив сам Макс (для заголовка), у порядку підписів. */
  userLabels: string[]
  /** Поля, змінені лише перерахунком. */
  recostLabels: string[]
  reason: string
}

/** Найбільший проміжок від початку події до наступного її запису. */
export const SAME_SAVE_MS = 1000

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Точна рівність знімків рядка (порядок ключів не важливий). */
function sameSnapshot(a: Values, b: Values): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) if (!same(a[k], b[k])) return false
  return true
}

const rowKey = (r: HistoryRow) => `${r.table_name}:${r.record_id}`

export function groupHistory(
  rows: readonly HistoryRow[],
  fieldsFor: (row: HistoryRow) => Record<string, string>,
): HistoryEvent[] {
  const sorted = [...rows].sort(
    (a, b) => Date.parse(a.changed_at) - Date.parse(b.changed_at) || a.id.localeCompare(b.id),
  )

  const batches: HistoryRow[][] = []
  for (const r of sorted) {
    const batch = batches.at(-1)
    if (batch && joins(batch, r)) batch.push(r)
    else batches.push([r])
  }
  // наступний запис того самого рядка після події — щоб знати, чи її кінцевий стан остаточний
  let index = 0
  const nextOf = new Map<HistoryRow[], Map<string, HistoryRow>>()
  for (const b of batches) {
    index += b.length
    const next = new Map<string, HistoryRow>()
    for (const r of sorted.slice(index)) if (!next.has(rowKey(r))) next.set(rowKey(r), r)
    nextOf.set(b, next)
  }
  return batches
    .map((b) => toEvent(b, fieldsFor, nextOf.get(b)!))
    .filter((e): e is HistoryEvent => e !== null)
    .reverse()
}

function joins(batch: HistoryRow[], r: HistoryRow): boolean {
  const first = batch[0]!
  if (Date.parse(r.changed_at) - Date.parse(first.changed_at) > SAME_SAVE_MS) return false
  // після самого лише перерахунку зміна чи скасування Максом — це вже інша дія
  const onlyRecost = batch.every((x) => x.source === 'recost' && x.action !== 'cancel')
  if (onlyRecost && (r.source !== 'recost' || r.action === 'cancel')) return false
  // попередній запис цього ж рядка в події має закінчитися саме тим, з чого почався цей
  const prev = batch.findLast((x) => rowKey(x) === rowKey(r))
  if (prev && !sameSnapshot(prev.new_values as Values, r.old_values as Values)) return false
  return true
}

function toEvent(
  batch: HistoryRow[],
  fieldsFor: (row: HistoryRow) => Record<string, string>,
  next: Map<string, HistoryRow>,
): HistoryEvent | null {
  const parts = new Map<string, HistoryPart>()
  const firstChange = new Map<string, { before: unknown; recost: boolean }>()
  for (const r of batch) {
    const key = rowKey(r)
    const part = parts.get(key) ?? {
      key,
      row: r,
      changes: [],
      cancelled: false,
      before: r.old_values as Values,
      after: null,
    }
    part.row = r
    if (r.action === 'cancel') part.cancelled = true
    const before = r.old_values as Values
    const after = r.new_values as Values
    const labels = fieldsFor(r)
    for (const field of Object.keys(labels)) {
      if (same(before[field], after[field])) continue
      const id = `${key}|${field}`
      if (!firstChange.has(id)) {
        firstChange.set(id, { before: before[field], recost: r.source === 'recost' })
      } else if (r.source !== 'recost') {
        firstChange.get(id)!.recost = false
      }
      const existing = part.changes.find((c) => c.field === field)
      if (existing) existing.after = after[field]
      else
        part.changes.push({
          field,
          label: labels[field]!,
          before: before[field],
          after: after[field],
          recost: r.source === 'recost',
        })
    }
    parts.set(key, part)
  }

  for (const part of parts.values()) {
    const last = part.row
    const following = next.get(part.key)
    const settled =
      last.source === 'recost' ||
      last.action === 'cancel' ||
      !following ||
      following.source !== 'recost' ||
      following.action === 'cancel'
    part.after = settled ? (last.new_values as Values) : null
    const labels = Object.keys(fieldsFor(part.row))
    part.changes = part.changes
      .map((c) => ({
        ...c,
        before: firstChange.get(`${part.key}|${c.field}`)!.before,
        recost: firstChange.get(`${part.key}|${c.field}`)!.recost,
      }))
      .filter((c) => !same(c.before, c.after))
      // спершу те, що змінив Макс, потім перераховане; усередині — порядок підписів
      .sort(
        (a, b) =>
          Number(a.recost) - Number(b.recost) || labels.indexOf(a.field) - labels.indexOf(b.field),
      )
  }

  const list = [...parts.values()].filter((p) => p.changes.length > 0 || p.cancelled)
  if (list.length === 0) return null

  const cancels = batch.filter((r) => r.action === 'cancel')
  // скасування всієї операції: скасовано головний запис (у продажу — заголовок), а не рядок
  const main = cancels.find((r) => r.table_name !== 'sale_items')
  const cancelled = Boolean(main) || cancels.length === batch.length
  const kind = cancelled ? 'cancel' : batch.some((r) => r.source !== 'recost') ? 'edit' : 'recost'
  const reasonOf = (r: HistoryRow | undefined) => {
    const v = (r?.new_values as Values | undefined)?.cancel_reason
    return typeof v === 'string' ? v : ''
  }

  const unique = (labels: string[]) => [...new Set(labels)]
  const all = list.flatMap((p) => p.changes)
  return {
    id: batch[0]!.id,
    at: batch[0]!.changed_at,
    kind,
    parts: list,
    userLabels: unique(all.filter((c) => !c.recost).map((c) => c.label)),
    recostLabels: unique(all.filter((c) => c.recost).map((c) => c.label)),
    reason: kind === 'cancel' ? reasonOf(main ?? cancels[0]) : '',
  }
}

const ACCUSATIVE: Record<string, string> = {
  Дата: 'дату',
  Сума: 'суму',
  Ціна: 'ціну',
  Категорія: 'категорію',
  'Разова назва': 'разову назву',
  'Сума за прайсом': 'суму за прайсом',
  'Частка отриманого': 'частку отриманого',
  'Що купили': 'опис',
  Отримано: 'отриману суму',
  'Разом за прайсом': 'суму за прайсом',
}

/** «кількість і дату», «кількість, ціну і суму». */
export function listLabels(labels: readonly string[]): string {
  // однакові слова (сума за прайсом продажу й рядка) — один раз
  const words = [
    ...new Set(labels.map((l) => ACCUSATIVE[l] ?? l.charAt(0).toLowerCase() + l.slice(1))),
  ]
  if (words.length <= 1) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} і ${words.at(-1)}`
}

/** Заголовок події: «Змінено кількість і дату», «Перераховано собівартість», «Скасовано». */
export function eventTitle(e: HistoryEvent): string {
  if (e.kind === 'cancel') return 'Скасовано'
  if (e.kind === 'recost') return `Перераховано ${listLabels(e.recostLabels)}`.trim()
  return e.userLabels.length > 0 ? `Змінено ${listLabels(e.userLabels)}` : 'Змінено'
}

/**
 * Пара «було → стало» без повторів: спільна одиниця («грн», «тубус») — один раз у кінці
 * («5 → 6 тубус»), у датах одного року рік — лише в новій («04.12 → 05.12.2026»).
 */
export function compactPair(before: string, after: string): [string, string] {
  const date = /^\d{2}\.\d{2}\.(\d{4})$/
  const a = date.exec(before)
  const b = date.exec(after)
  if (a && b && a[1] === b[1]) return [before.slice(0, 5), after]
  const numeric = /^[−-]?\d/
  if (numeric.test(before) && numeric.test(after)) {
    const sa = before.lastIndexOf(' ')
    const sb = after.lastIndexOf(' ')
    if (sa > 0 && sb > 0) {
      const unit = before.slice(sa)
      if (unit === after.slice(sb) && !/\d/.test(unit)) return [before.slice(0, sa), after]
    }
  }
  return [before, after]
}
