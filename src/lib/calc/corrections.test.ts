import { describe, expect, it } from 'vitest'
import { correctionsFrom, type HistoryLike, kyivDateOf, toMicros } from './corrections'

const OBJ = 'obj-c'
const DONE = '2026-10-15T09:00:00.000Z'
let n = 0
const row = (
  table: 'expenses' | 'usages',
  changedAt: string,
  oldV: Record<string, unknown>,
  newV: Record<string, unknown>,
  action: 'update' | 'cancel' = 'update',
  source: 'user' | 'recost' = 'user',
): HistoryLike => ({
  id: `h${++n}`,
  table_name: table,
  record_id: `r-${table}`,
  action,
  source,
  changed_at: changedAt,
  old_values: { object_id: OBJ, ...oldV },
  new_values: { object_id: OBJ, ...newV },
})

describe("виправлення завершених об'єктів (як у SQL етапу 6)", () => {
  it('Н: +300, +800, +550 = +1 650; зміна кількості окремо не рахується', () => {
    const rows = [
      row('expenses', '2026-11-05T10:00:00Z', { amount: 1500 }, { amount: 1200 }),
      row('expenses', '2026-11-05T10:05:00Z', { amount: 800 }, { amount: 800 }, 'cancel'),
      // кількість 3 → 2: запис користувача (собівартість та сама) + запис перерахунку
      row(
        'usages',
        '2026-11-06T08:00:00Z',
        { qty: 3, total_cost: 1650 },
        { qty: 2, total_cost: 1650 },
      ),
      row(
        'usages',
        '2026-11-06T08:00:00.001Z',
        { qty: 2, total_cost: 1650 },
        { qty: 2, total_cost: 1100 },
        'update',
        'recost',
      ),
    ]
    const c = correctionsFrom(rows, OBJ, DONE)
    expect(c.map((x) => x.amount)).toEqual([30_000, 80_000, 55_000])
    expect(c.reduce((s, x) => s + x.amount, 0)).toBe(165_000)
    expect(c[2]?.source).toBe('recost')
  })

  it('К1–К3: −300, +100, +1 200 = +1 000', () => {
    const rows = [
      row('expenses', '2026-11-01T10:00:00Z', { amount: 1000 }, { amount: 1300 }),
      row('expenses', '2026-11-02T10:00:00Z', { amount: 1300 }, { amount: 1200 }),
      row('expenses', '2026-11-03T10:00:00Z', { amount: 1200 }, { amount: 1200 }, 'cancel'),
    ]
    expect(correctionsFrom(rows, OBJ, DONE).map((x) => x.amount)).toEqual([
      -30_000, 10_000, 120_000,
    ])
  })

  it("зміни до завершення, інших об'єктів і без зміни суми — не рахуються", () => {
    const rows = [
      row('expenses', '2026-10-14T10:00:00Z', { amount: 1000 }, { amount: 900 }),
      row('expenses', DONE, { amount: 900 }, { amount: 800 }), // рівно в момент завершення — ні
      {
        ...row('expenses', '2026-11-01T10:00:00Z', { amount: 1 }, { amount: 2 }),
        old_values: { object_id: 'other', amount: 1 },
      },
      row(
        'expenses',
        '2026-11-01T10:00:00Z',
        { amount: 500, comment: 'a' },
        { amount: 500, comment: 'b' },
      ),
      row(
        'usages',
        '2026-11-02T10:00:00Z',
        { total_cost: 200 },
        { total_cost: 300 },
        'update',
        'recost',
      ),
    ]
    const c = correctionsFrom(rows, OBJ, DONE)
    expect(c).toHaveLength(1)
    expect(c[0]).toMatchObject({ table: 'usages', amount: -10_000, before: 20_000, after: 30_000 })
    expect(correctionsFrom(rows, OBJ, null)).toEqual([])
  })

  it('порівняння до мікросекунди (як у PostgreSQL), формат часу з бази', () => {
    const done = '2026-11-26T19:17:29.483713+00:00'
    const rows = [
      // та сама мілісекунда, але на 600 мкс пізніше — враховується
      row('expenses', '2026-11-26T19:17:29.484313+00:00', { amount: 1500 }, { amount: 1200 }),
      // на 13 мкс раніше за завершення — не враховується
      row('expenses', '2026-11-26T19:17:29.4837+00:00', { amount: 1200 }, { amount: 1100 }),
    ]
    const c = correctionsFrom(rows, OBJ, done)
    expect(c.map((x) => x.amount)).toEqual([30_000])
    expect(toMicros('2026-11-26 19:17:29.5+00')).toBe(toMicros('2026-11-26T19:17:29.500000Z'))
  })

  it('дата — київська: 23:30 31.10 за Києвом — жовтень, 00:30 1.11 — листопад', () => {
    expect(kyivDateOf('2026-10-31T21:30:00Z')).toBe('2026-10-31') // EET (UTC+2)
    expect(kyivDateOf('2026-10-31T22:30:00Z')).toBe('2026-11-01')
  })
})
