import { describe, expect, it } from 'vitest'
import { monthPeriod, type Op } from '@/lib/calc/finance'
import { groupOps, makeDrill } from './drill'
import { chartMonths, periodKind, periodTitle, recentMonths } from './period'

function op(over: Partial<Op>): Op {
  return {
    kind: 'expense',
    id: Math.random().toString(36),
    date: '2026-11-10',
    happenedAt: '2026-11-10T10:00:00Z',
    cancelled: false,
    cancelReason: '',
    objectId: null,
    objectAddress: null,
    party: null,
    categoryId: null,
    categoryName: null,
    categoryKey: null,
    itemId: null,
    itemName: null,
    qty: null,
    title: '',
    comment: '',
    moneyIn: 0,
    moneyOut: 0,
    stockIn: 0,
    stockOutObjects: 0,
    stockOutSales: 0,
    profit: 0,
    revenue: 0,
    sourceTable: null,
    sourceId: null,
    oldValue: null,
    newValue: null,
    stockAdjust: 0,
    ...over,
  }
}

describe('період: вид і назва', () => {
  it('місяць, рік, довільний період', () => {
    expect(periodKind(monthPeriod('2026-03'))).toBe('month')

    const year = { from: '2025-01-01', to: '2025-12-31' }
    expect(periodKind(year)).toBe('year')
    expect(periodTitle(year)).toBe('2025 рік')

    const custom = { from: '2026-11-10', to: '2026-11-20' }
    expect(periodKind(custom)).toBe('custom')
  })

  it('готові періоди: останні 3 місяці — з 1-го числа, до сьогодні', () => {
    expect(recentMonths('2026-12-07', 3)).toEqual({ from: '2026-10-01', to: '2026-12-07' })
  })

  it('місяці графіка: для місяця — увесь його рік; рік — його 12; період — його місяці', () => {
    const m = chartMonths(monthPeriod('2026-03'))
    expect(m).toHaveLength(12)
    expect(m[0]).toBe('2026-01')
    expect(m[11]).toBe('2026-12')
    expect(chartMonths(monthPeriod('2027-01'))[0]).toBe('2027-01')
    expect(chartMonths({ from: '2026-01-01', to: '2026-12-31' })).toHaveLength(12)
    expect(chartMonths({ from: '2026-10-15', to: '2026-12-02' })).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
    ])
  })
})

describe('деталізація: групи → операції', () => {
  const ops = [
    op({ kind: 'payment', objectId: 'A', objectAddress: 'вул. А', moneyIn: 30_000 }),
    op({ kind: 'payment', objectId: 'A', objectAddress: 'вул. А', moneyIn: 20_000 }),
    op({ kind: 'payment', objectId: 'B', objectAddress: 'вул. Б', moneyIn: 70_000 }),
    op({ kind: 'sale', moneyIn: 5_000 }),
    op({ kind: 'payment', objectId: 'B', moneyIn: 99_999, cancelled: true }),
    op({ kind: 'payment', objectId: 'B', moneyIn: 1_000, date: '2026-12-01' }),
  ]
  const nov = monthPeriod('2026-11')

  it('надійшло → групи за видом; сума груп = підсумку; скасовані й інші місяці — поза', () => {
    const d = makeDrill(ops, nov, { measure: 'moneyIn' }, { title: 'Надійшло', by: 'kind' })
    expect(d.total).toBe(125_000)
    expect(d.groups?.map((g) => [g.label, g.total])).toEqual([
      ["Оплати за об'єкти", 120_000],
      ['Продажі матеріалів', 5_000],
    ])
    expect(d.groups?.reduce((s, g) => s + g.total, 0)).toBe(d.total)
  })

  it("оплати → групи за об'єктом, від більшої суми", () => {
    const g = groupOps(
      ops.filter((o) => o.kind === 'payment' && !o.cancelled && o.date < '2026-12-01'),
      'object',
      'moneyIn',
    )
    expect(g.map((x) => [x.label, x.total, x.rows.length])).toEqual([
      ['вул. Б', 70_000, 1],
      ['вул. А', 50_000, 2],
    ])
  })

  it('одна група — без проміжного рівня, одразу операції', () => {
    const d = makeDrill(
      ops,
      nov,
      { kinds: ['sale'], measure: 'moneyIn' },
      { title: 'Продажі', by: 'object' },
    )
    expect(d.groups).toBeNull()
    expect(d.rows).toHaveLength(1)
  })
})
