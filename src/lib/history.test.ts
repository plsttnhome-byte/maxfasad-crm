import { describe, expect, it } from 'vitest'
import {
  compactPair,
  eventTitle,
  groupHistory,
  type HistoryRow,
  listLabels,
  SAME_SAVE_MS,
} from './history'

const USAGE = { qty: 'Кількість', total_cost: 'Собівартість', date: 'Дата', comment: 'Коментар' }
const fields = () => USAGE

let n = 0
/** Запис історії: `before` — повний знімок до зміни, `patch` — що змінилося. */
function row(
  at: string,
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
  opts: Partial<Pick<HistoryRow, 'source' | 'action' | 'table_name' | 'record_id'>> = {},
): HistoryRow {
  n += 1
  return {
    id: `h${String(n).padStart(3, '0')}`,
    owner_id: 'me',
    table_name: opts.table_name ?? 'usages',
    record_id: opts.record_id ?? 'u1',
    action: opts.action ?? 'update',
    source: opts.source ?? 'user',
    changed_at: at,
    old_values: before,
    new_values: { ...before, ...patch },
  } as HistoryRow
}

const T = '2026-12-05T11:42:01.006Z'
const plus = (ms: number) => new Date(Date.parse(T) + ms).toISOString()
const s0 = { qty: 5, total_cost: 1472.97, date: '2026-12-04', comment: '', cancelled_at: null }
const s1 = { ...s0, qty: 6, date: '2026-12-05' }

describe('groupHistory — одне збереження = одна подія', () => {
  it('зміна Максом + перерахунок того ж збереження → одна подія «Змінено кількість і дату»', () => {
    const events = groupHistory(
      [
        row(T, s0, { qty: 6, date: '2026-12-05' }),
        row(plus(11), s1, { total_cost: 1767.57 }, { source: 'recost' }),
      ],
      fields,
    )
    expect(events).toHaveLength(1)
    const e = events[0]!
    expect(e.kind).toBe('edit')
    expect(eventTitle(e)).toBe('Змінено кількість і дату')
    expect(e.parts[0]!.changes.map((c) => [c.label, c.before, c.after, c.recost])).toEqual([
      ['Кількість', 5, 6, false],
      ['Дата', '2026-12-04', '2026-12-05', false],
      ['Собівартість', 1472.97, 1767.57, true],
    ])
  })

  it('окремий перерахунок (через зміну закупівлі) — окрема подія, не зливається зі зміною', () => {
    const events = groupHistory(
      [
        row(T, s0, { qty: 6, date: '2026-12-05' }),
        row(plus(11), s1, { total_cost: 1767.57 }, { source: 'recost' }),
        row(
          plus(60_000),
          { ...s1, total_cost: 1767.57 },
          { total_cost: 1800 },
          { source: 'recost' },
        ),
      ],
      fields,
    )
    expect(events.map((e) => eventTitle(e))).toEqual([
      'Перераховано собівартість',
      'Змінено кількість і дату',
    ])
    expect(events[0]!.parts[0]!.changes).toEqual([
      expect.objectContaining({ before: 1767.57, after: 1800, recost: true }),
    ])
  })

  it('дві зміни поспіль (кожна зі своїм перерахунком) — дві події, новіша першою', () => {
    const a = { ...s0, qty: 3, total_cost: 883.78 }
    const events = groupHistory(
      [
        row(T, a, { qty: 5 }),
        row(plus(10), { ...a, qty: 5 }, { total_cost: 1472.97 }, { source: 'recost' }),
        row(plus(16_000), s0, { qty: 6, date: '2026-12-05' }),
        row(plus(16_011), s1, { total_cost: 1767.57 }, { source: 'recost' }),
      ],
      fields,
    )
    expect(events).toHaveLength(2)
    expect(events[0]!.parts[0]!.changes.find((c) => c.field === 'qty')).toMatchObject({
      before: 5,
      after: 6,
    })
    expect(events[1]!.parts[0]!.changes.find((c) => c.field === 'qty')).toMatchObject({
      before: 3,
      after: 5,
    })
  })

  it('перерахунок, що прийшов пізніше ніж за 1 с, не приєднується', () => {
    const events = groupHistory(
      [
        row(T, s0, { qty: 6, date: '2026-12-05' }),
        row(plus(SAME_SAVE_MS + 1), s1, { total_cost: 1767.57 }, { source: 'recost' }),
      ],
      fields,
    )
    expect(events).toHaveLength(2)
  })

  it('ланцюжок знімків розірваний (рядок змінювали між ними) — не об’єднується', () => {
    const events = groupHistory(
      [
        row(T, s0, { qty: 6, date: '2026-12-05' }),
        // «до» не збігається з «після» попереднього: між ними було щось інше
        row(plus(5), { ...s1, comment: 'інше' }, { total_cost: 1767.57 }, { source: 'recost' }),
      ],
      fields,
    )
    expect(events).toHaveLength(2)
  })

  it('після самого перерахунку нова зміна Максом — окрема подія навіть у межах 1 с', () => {
    const events = groupHistory(
      [
        row(T, s0, { total_cost: 1500 }, { source: 'recost' }),
        row(plus(200), { ...s0, total_cost: 1500 }, { qty: 6 }),
      ],
      fields,
    )
    expect(events.map((e) => e.kind)).toEqual(['edit', 'recost'])
  })

  it('поле, яке повернулося до початкового значення, не показується; без змін — немає події', () => {
    const events = groupHistory(
      [
        row(T, s0, { qty: 6 }),
        row(plus(5), { ...s0, qty: 6 }, { qty: 5 }),
        row(plus(60_000), s0, { updated_at: 'x' }),
      ],
      fields,
    )
    expect(events).toEqual([])
  })

  it('скасування — «Скасовано» з причиною; дата й час події зберігаються', () => {
    const [e] = groupHistory(
      [row(T, s0, { cancelled_at: T, cancel_reason: 'двічі' }, { action: 'cancel' })],
      fields,
    )
    expect(e).toMatchObject({ kind: 'cancel', reason: 'двічі', at: T })
    expect(eventTitle(e!)).toBe('Скасовано')
  })

  it('продаж: заголовок і рядки одного збереження + перерахунок — одна подія з частинами', () => {
    const head = { date: '2026-12-01', amount_received: 1000, list_total: 1000 }
    const line = { qty: 2, cost: 100, revenue: 1000, list_amount: 1000 }
    const forSale = (r: HistoryRow): Record<string, string> =>
      r.table_name === 'sales'
        ? { date: 'Дата', amount_received: 'Отримано' }
        : { qty: 'Кількість', cost: 'Собівартість' }
    const L = { table_name: 'sale_items', record_id: 'l1' } as const
    const events = groupHistory(
      [
        row(T, head, { amount_received: 1500 }, { table_name: 'sales', record_id: 's1' }),
        row(plus(3), line, { qty: 3 }, L),
        row(plus(4), { ...line, qty: 3 }, { revenue: 1500 }, L),
        row(plus(9), { ...line, qty: 3, revenue: 1500 }, { cost: 150 }, { ...L, source: 'recost' }),
      ],
      forSale,
    )
    expect(events).toHaveLength(1)
    expect(eventTitle(events[0]!)).toBe('Змінено отриману суму і кількість')
    expect(events[0]!.parts.map((p) => p.changes.map((c) => `${c.before}→${c.after}`))).toEqual([
      ['1000→1500'],
      ['2→3', '100→150'],
    ])
  })

  it('скасування продажу разом із рядками — одна подія «Скасовано»', () => {
    const L = { table_name: 'sale_items', action: 'cancel' } as const
    const events = groupHistory(
      [
        row(
          T,
          { cancelled_at: null },
          { cancelled_at: T, cancel_reason: 'помилка' },
          {
            table_name: 'sales',
            record_id: 's1',
            action: 'cancel',
          },
        ),
        row(plus(2), { cancelled_at: null }, { cancelled_at: T }, { ...L, record_id: 'l1' }),
        row(plus(3), { cancelled_at: null }, { cancelled_at: T }, { ...L, record_id: 'l2' }),
      ],
      () => ({}),
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'cancel', reason: 'помилка' })
  })
})

describe('підписи й пари значень', () => {
  it('перелік полів у знахідному відмінку', () => {
    expect(listLabels(['Кількість', 'Дата'])).toBe('кількість і дату')
    expect(listLabels(['Сума', 'Категорія', 'Коментар'])).toBe('суму, категорію і коментар')
    expect(listLabels(['Ціна'])).toBe('ціну')
    expect(listLabels(['Сума', 'Що купили'])).toBe('суму і опис')
    // продаж: «разом за прайсом» і «сума за прайсом» рядків — одне слово
    expect(listLabels(['Отримано', 'Разом за прайсом', 'Кількість', 'Сума за прайсом'])).toBe(
      'отриману суму, суму за прайсом і кількість',
    )
  })

  it('«старе → нове» без повторів одиниці й року', () => {
    expect(compactPair('5 тубус', '6 тубус')).toEqual(['5', '6 тубус'])
    expect(compactPair('1 473 грн', '1 768 грн')).toEqual(['1 473', '1 768 грн'])
    expect(compactPair('1,5 мішок', '3 мішок')).toEqual(['1,5', '3 мішок'])
    expect(compactPair('04.12.2026', '05.12.2026')).toEqual(['04.12', '05.12.2026'])
    expect(compactPair('31.12.2025', '02.01.2026')).toEqual(['31.12.2025', '02.01.2026'])
    // назви не скорочуються, навіть якщо закінчуються однаково
    expect(compactPair('Клей 25 кг', 'Клей 30 кг')).toEqual(['Клей 25 кг', 'Клей 30 кг'])
    expect(compactPair('—', '5 тубус')).toEqual(['—', '5 тубус'])
  })
})
