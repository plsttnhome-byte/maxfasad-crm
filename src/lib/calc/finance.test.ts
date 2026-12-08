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
  spendGroups,
  toCsv,
  toOp,
  topObjects,
} from './finance'
import { opDetails, opTitle } from '@/features/finance/labels'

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
    stock_adjust: 0,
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
      adjusted: 0,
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
      adjusted: 0,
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

  it("«куди пішли» трьома групами: матеріали, витрати на об'єкти, загальні; разом = витрачено", () => {
    const ops = [
      op('purchase', '2026-11-02', { money_out: 300 }),
      op('expense', '2026-11-03', {
        ...C,
        category_name: 'Бригада',
        category_key: 'crew',
        money_out: 120,
      }),
      op('expense', '2026-11-04', {
        ...C,
        category_name: 'Доставка',
        category_key: 'del',
        money_out: 30,
      }),
      op('expense', '2026-11-05', { category_name: 'Оренда', category_key: 'rent', money_out: 50 }),
      op('expense', '2026-11-06', {
        category_name: 'Оренда',
        category_key: 'rent',
        money_out: 999,
        cancelled_at: '2026-11-07T10:00:00+00:00',
      }),
    ]
    const { groups, total } = spendGroups(ops, nov)
    expect(total).toBe(overview(ops, nov, 0).money.out)
    expect(groups.map((g) => [g.key, g.total, g.categories])).toEqual([
      ['purchases', 30_000, []],
      [
        'objectExpenses',
        15_000,
        [
          { name: 'Бригада', total: 12_000 },
          { name: 'Доставка', total: 3_000 },
        ],
      ],
      ['generalExpenses', 5_000, [{ name: 'Оренда', total: 5_000 }]],
    ])
    for (const g of groups.slice(1))
      expect(g.categories.reduce((a, c) => a + c.total, 0)).toBe(g.total)
    expect(groups.reduce((a, g) => a + g.total, 0)).toBe(total)
    for (const g of groups) expect(detailRows(ops, nov, g.filter).total).toBe(g.total)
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

describe('виправлення вартості робіт завершеного об’єкта (міграція 20261130153409)', () => {
  // завершено в жовтні: 120 000 помилково, витрати 1 000 → фінальний прибуток 119 000;
  // у листопаді виправлено на 12 000 → рядок виправлення −108 000 (нове − старе), revenue 0
  const ops: Op[] = [
    op('completion', '2026-10-20', { ...C, profit: 119000, revenue: 120000 }),
    op('payment', '2026-11-05', { ...C, party_name: 'Клієнт', money_in: 5000 }),
    op('correction', '2026-11-28', {
      ...C,
      title: 'user',
      profit: -108000,
      source_table: 'objects',
      source_id: 'C',
      old_value: 120000,
      new_value: 12000,
    }),
  ]

  it('жовтень не переписується; у листопаді — виправлення рівно один раз', () => {
    const oct = overview(ops, monthPeriod('2026-10'), 0).profit
    expect(oct.works).toBe(11_900_000)
    expect(oct.business).toBe(11_900_000)
    const nov = overview(ops, monthPeriod('2026-11'), 0)
    expect(nov.profit.corrections).toBe(-10_800_000)
    expect(nov.profit.business).toBe(-10_800_000)
    // виправлення не є ні новим завершенням, ні виручкою
    expect(nov.profit.works).toBe(0)
    expect(nov.profit.worksRevenue).toBe(0)
    // оплата після завершення — лише гроші, не прибуток
    expect(nov.money.payments).toBe(500_000)
    // за обидва місяці разом: 12 000 − 1 000 = 11 000
    const both = overview(ops, { from: '2026-10-01', to: '2026-11-30' }, 0).profit
    expect(both.business).toBe(1_100_000)
  })

  it('назва й деталі рядка у списку операцій', () => {
    const row = ops[2]!
    expect(opTitle(row)).toBe('Виправлення · вартість робіт')
    expect(opDetails(row)).toMatch(/120\s000 грн → 12\s000 грн/)
  })
})

describe('коригування складу: списання — у прибутку, надлишок — ні; гроші не рухаються', () => {
  // склад зараз 10 000; у грудні: списання 300 (пошкоджено), надлишок 200 (перерахунок), скасоване списання 999
  const ops = [
    op('purchase', '2026-11-20', {
      money_out: 5000,
      stock_in: 5000,
      item_id: 'X',
      item_name: 'Клей',
    }),
    op('adjustment', '2026-12-02', {
      item_id: 'X',
      item_name: 'Клей',
      qty: -3,
      title: 'writeoff',
      profit: -300,
      stock_adjust: -300,
    }),
    op('adjustment', '2026-12-03', {
      item_id: 'X',
      item_name: 'Клей',
      qty: 2,
      title: 'count',
      profit: 0,
      stock_adjust: 200,
    }),
    op('adjustment', '2026-12-03', {
      item_id: 'X',
      item_name: 'Клей',
      qty: -9,
      title: 'lost',
      profit: -999,
      stock_adjust: -999,
      cancelled_at: '2026-12-03T12:00:00Z',
    }),
  ]
  const dec = overview(ops, monthPeriod('2026-12'), 1_000_000)
  const nov = overview(ops, monthPeriod('2026-11'), 1_000_000)

  it('прибуток бізнесу місяця зменшує лише активне списання; надлишок прибутку не дає', () => {
    expect(dec.profit.writeOffs).toBe(-30_000)
    expect(dec.profit.business).toBe(-30_000)
    expect(nov.profit.writeOffs).toBe(0)
  })

  it('гроші не змінюються', () => {
    expect(dec.money).toMatchObject({ in: 0, out: 0, net: 0 })
  })

  it('склад: ± коригування за період, на початок / на кінець сходяться', () => {
    expect(dec.stock).toEqual({
      start: 1_010_000,
      bought: 0,
      toObjects: 0,
      sold: 0,
      adjusted: -10_000,
      end: 1_000_000,
    })
    // листопад закінчився до коригувань: на кінець = зараз − (−300 + 200)
    expect(nov.stock.end).toBe(1_010_000)
  })

  it('рядки операцій: назва, причина, кількість зі знаком і сума', () => {
    const [, damaged, surplus] = ops
    expect(opTitle(damaged!)).toBe('Списання · Клей')
    expect(opDetails(damaged!)).toBe('Списання зі складу · −3')
    expect(opDetails(surplus!)).toBe('Перерахунок (прибрано з CRM) · +2')
    // старий перерахунок зберігає свою назву, а не «Списання»
    expect(opTitle(surplus!)).toBe('Перерахунок (прибрано з CRM) · Клей')
  })
})
