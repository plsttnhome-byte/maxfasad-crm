import { describe, expect, it } from 'vitest'
import {
  change,
  csvNumber,
  detailRows,
  EMPTY_OPS_FILTER,
  filterOps,
  inflowGroups,
  monthPeriod,
  type Op,
  type OperationRow,
  outflowGroups,
  overview,
  previousPeriod,
  purchaseGroups,
  toCsv,
  toOp,
  topObjects,
} from './finance'

/** Рядок v_operations для тесту (гривні, як у базі). */
let n = 0
function op(kind: string, date: string, over: Partial<OperationRow> = {}): Op {
  n += 1
  return toOp({
    kind,
    id: `id-${n}`,
    date,
    happened_at: `${date}T10:00:00.${String(n).padStart(6, '0')}+00:00`,
    cancelled_at: null,
    cancel_reason: '',
    object_id: null,
    object_address: null,
    party_name: null,
    category_id: null,
    category_name: null,
    category_key: null,
    item_id: null,
    item_name: null,
    qty: null,
    title: '',
    comment: '',
    money_in: 0,
    money_out: 0,
    stock_in: 0,
    stock_out_objects: 0,
    stock_out_sales: 0,
    profit: 0,
    revenue: 0,
    source_table: null,
    source_id: null,
    old_value: null,
    new_value: null,
    ...over,
  })
}

const C = { object_id: 'C', object_address: 'C' }
const D = { object_id: 'D', object_address: 'Д' }
const rent = { category_id: 'rent', category_name: 'Оренда', category_key: 'rent' }
const transport = { category_id: 'tr', category_name: 'Транспорт / паливо', category_key: 'tr' }
const ads = { category_id: 'ads', category_name: 'Реклама', category_key: 'ads' }
const plaster = { item_id: 'pl', item_name: 'Штукатурка' }

/** Сценарій Н з плану v15 — так, як рядки виглядають після всіх листопадових змін. */
const H: Op[] = [
  op('purchase', '2026-10-01', { ...plaster, qty: 3, money_out: 1650, stock_in: 1650 }),
  op('payment', '2026-10-05', { ...C, party_name: 'Клієнт', money_in: 70000 }),
  op('expense', '2026-10-10', { ...C, ...rent, money_out: 800 }),
  op('expense', '2026-10-10', {
    ...C,
    ...rent,
    money_out: 800,
    cancelled_at: '2026-11-05T09:00:00Z',
  }),
  op('expense', '2026-10-12', { ...C, ...transport, money_out: 1200 }),
  op('usage', '2026-10-12', { ...C, ...plaster, qty: 2, stock_out_objects: 1100 }),
  op('completion', '2026-10-15', { ...C, party_name: 'Клієнт', profit: 95250, revenue: 100000 }),
  op('payment', '2026-11-03', { ...C, party_name: 'Клієнт', money_in: 30000 }),
  op('correction', '2026-11-05', { ...C, ...transport, profit: 300 }),
  op('correction', '2026-11-05', { ...C, ...rent, profit: 800 }),
  op('correction', '2026-11-06', { ...C, ...plaster, profit: 550 }),
  op('purchase', '2026-11-10', { ...plaster, qty: 20, money_out: 11000, stock_in: 11000 }),
  op('sale', '2026-11-12', {
    item_name: 'Штукатурка × 5',
    money_in: 3750,
    stock_out_sales: 2750,
    profit: 1000,
    revenue: 3750,
  }),
  op('usage', '2026-11-14', { ...D, ...plaster, qty: 3, stock_out_objects: 1650 }),
  op('expense', '2026-11-20', { ...ads, money_out: 2000, profit: -2000 }),
]
const STOCK_NOW = 715_000 // 13 × 550

describe('періоди', () => {
  it('місяць, попередній місяць, довільний період такої ж довжини', () => {
    expect(monthPeriod('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(previousPeriod(monthPeriod('2026-03'))).toEqual(monthPeriod('2026-02'))
    expect(previousPeriod(monthPeriod('2026-01'))).toEqual(monthPeriod('2025-12'))
    expect(previousPeriod({ from: '2026-11-10', to: '2026-11-19' })).toEqual({
      from: '2026-10-31',
      to: '2026-11-09',
    })
  })
})

describe('огляд: сценарій Н до гривні', () => {
  const oct = overview(H, monthPeriod('2026-10'), STOCK_NOW)
  const nov = overview(H, monthPeriod('2026-11'), STOCK_NOW)

  it('жовтень: надійшло 70 000, витрачено 3 650, прибуток 95 250 (95,3 %)', () => {
    expect(oct.money).toMatchObject({ in: 7_000_000, out: 365_000, net: 6_635_000 })
    expect(oct.profit).toMatchObject({ works: 9_525_000, business: 9_525_000, marginWorks: 95.3 })
    expect(oct.stock).toEqual({
      start: 0,
      bought: 165_000,
      toObjects: 110_000,
      sold: 0,
      end: 55_000,
    })
  })

  it('листопад: надійшло 33 750, витрачено 13 000; склад 550 + 11 000 − 1 650 − 2 750 = 7 150', () => {
    expect(nov.money).toEqual({
      in: 3_375_000,
      payments: 3_000_000,
      sales: 375_000,
      out: 1_300_000,
      purchases: 1_100_000,
      expenses: 200_000,
      net: 2_075_000,
    })
    expect(nov.stock).toEqual({
      start: 55_000,
      bought: 1_100_000,
      toObjects: 165_000,
      sold: 275_000,
      end: 715_000,
    })
  })

  it('листопад: прибуток = продажі 1 000 + виправлення 1 650 − 2 000 = 650; закупівля не в прибутку', () => {
    expect(nov.profit).toMatchObject({
      works: 0,
      sales: 100_000,
      corrections: 165_000,
      generalExpenses: 200_000,
      business: 65_000,
      marginSales: 26.7,
      // 650 ÷ (0 + 3 750)
      marginBusiness: 17.3,
    })
    expect(oct.profit.business + nov.profit.business).toBe(9_590_000) // разом 95 900
  })

  it('маржинальність без бази — «—» (null)', () => {
    expect(overview([], monthPeriod('2026-11'), 0).profit.marginBusiness).toBeNull()
  })

  it('порівняння з попереднім періодом', () => {
    expect(change(nov.money.in, oct.money.in)).toEqual({ amount: -3_625_000, percent: -51.8 })
    expect(change(100, 0).percent).toBeNull()
  })
})

describe('деталізація = підсумку', () => {
  const nov = monthPeriod('2026-11')
  const o = overview(H, nov, STOCK_NOW)

  it('кожна група «куди пішли гроші» дорівнює сумі своїх рядків; разом = витрачено', () => {
    const { groups, total } = outflowGroups(H, nov)
    expect(total).toBe(o.money.out)
    expect(groups.map((g) => [g.label, g.total])).toEqual([
      ['Закупівлі матеріалів', 1_100_000],
      ['Реклама', 200_000],
    ])
    for (const g of groups) expect(detailRows(H, nov, g.filter).total).toBe(g.total)
    expect(purchaseGroups(H, nov)[0]).toMatchObject({
      label: 'Штукатурка',
      total: 1_100_000,
      share: 1,
    })
  })

  it('надходження: оплати й продажі окремо', () => {
    const { groups, total } = inflowGroups(H, nov)
    expect(total).toBe(o.money.in)
    for (const g of groups) expect(detailRows(H, nov, g.filter).total).toBe(g.total)
  })

  it('прибуток бізнесу = сума рядків з прибутком; скасовані не входять', () => {
    expect(detailRows(H, nov, { measure: 'profit' }).total).toBe(o.profit.business)
    const oct = monthPeriod('2026-10')
    const rentRows = detailRows(H, oct, {
      kinds: ['expense'],
      categoryKey: 'rent',
      measure: 'moneyOut',
    })
    expect(rentRows.rows).toHaveLength(1) // дубль скасовано
    expect(rentRows.total).toBe(80_000)
  })

  it("склад: закуплено, на об'єкти, продано", () => {
    expect(detailRows(H, nov, { measure: 'stockIn' }).total).toBe(o.stock.bought)
    expect(detailRows(H, nov, { measure: 'stockOutObjects' }).total).toBe(o.stock.toObjects)
    expect(detailRows(H, nov, { measure: 'stockOutSales' }).total).toBe(o.stock.sold)
  })

  it("загальні витрати — лише без об'єкта; витрати об'єкта не віднімаються вдруге", () => {
    expect(
      detailRows(H, nov, { kinds: ['expense'], generalOnly: true, measure: 'moneyOut' }).total,
    ).toBe(o.profit.generalExpenses)
    const oct = overview(H, monthPeriod('2026-10'), STOCK_NOW)
    expect(oct.profit.generalExpenses).toBe(0)
  })

  it('разові категорії зводяться за ключем', () => {
    const ops = [
      op('expense', '2026-11-02', {
        category_name: 'Риштування',
        category_key: 'once:риштування',
        money_out: 100,
      }),
      op('expense', '2026-11-03', {
        category_name: 'РИШТУВАННЯ ',
        category_key: 'once:риштування',
        money_out: 50,
      }),
    ]
    const { groups } = outflowGroups(ops, nov)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ total: 15_000, oneTime: true })
  })

  it("найприбутковіші об'єкти — завершені в періоді", () => {
    expect(topObjects(H, monthPeriod('2026-10'))).toEqual([
      {
        objectId: 'C',
        address: 'C',
        client: 'Клієнт',
        profit: 9_525_000,
        price: 10_000_000,
        margin: 95.3,
      },
    ])
    expect(topObjects(H, nov)).toEqual([])
  })
})

describe('список операцій', () => {
  const all = { from: '2026-10-01', to: '2026-11-30' }
  it("напрям, тип, об'єкт, «лише загальні», пошук, скасовані", () => {
    expect(filterOps(H, all, EMPTY_OPS_FILTER)).toHaveLength(H.length - 1)
    expect(filterOps(H, all, { ...EMPTY_OPS_FILTER, showCancelled: true })).toHaveLength(H.length)
    expect(
      filterOps(H, all, { ...EMPTY_OPS_FILTER, direction: 'none' }).map((o) => o.kind),
    ).toEqual(['usage', 'correction', 'correction', 'correction', 'completion', 'usage'])
    expect(
      filterOps(H, all, { ...EMPTY_OPS_FILTER, object: 'general' }).map((o) => o.kind),
    ).toEqual(['expense', 'sale', 'purchase', 'purchase'])
    expect(filterOps(H, all, { ...EMPTY_OPS_FILTER, search: 'оренда' })).toHaveLength(2)
    expect(filterOps(H, all, { ...EMPTY_OPS_FILTER, kind: 'sale' })).toHaveLength(1)
  })
})

describe('CSV', () => {
  it('BOM, «;», кома в числах, лапки для спецсимволів', () => {
    expect(csvNumber(120_050)).toBe('1200,50')
    expect(csvNumber(-5)).toBe('-0,05')
    expect(
      toCsv([
        ['Дата', 'Опис'],
        ['28.11.2026', 'клей; "Церезит"'],
      ]),
    ).toBe('﻿Дата;Опис\r\n28.11.2026;"клей; ""Церезит"""\r\n')
  })
})
