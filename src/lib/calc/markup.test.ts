import { describe, expect, it } from 'vitest'
import {
  activeObjectMoney,
  completedObjectMoney,
  formatMarkupPercent,
  markupAmount,
  objectMoneyFromSummary,
  parsePercent,
  percentToInput,
  qtyTimesPrice,
  recordClientAmount,
  recordMarkup,
  shownPercent,
} from './markup'

describe('parsePercent', () => {
  it('приймає цілі й дробові з комою чи крапкою', () => {
    expect(parsePercent('30')).toBe(30)
    expect(parsePercent('12,5')).toBe(12.5)
    expect(parsePercent(' 7.25 % ')).toBe(7.25)
    expect(parsePercent('0')).toBe(0)
    expect(parsePercent('1000')).toBe(1000)
  })
  it('відхиляє порожнє, від’ємне, понад 1000 і 3 знаки', () => {
    expect(parsePercent('')).toBeNull()
    expect(parsePercent('-5')).toBeNull()
    expect(parsePercent('1000,01')).toBeNull()
    expect(parsePercent('10,005')).toBeNull()
    expect(parsePercent('abc')).toBeNull()
  })
})

describe('markupAmount — як round(numeric, 2) у базі', () => {
  it('приклади з перевірок бази', () => {
    expect(markupAmount(50000, 30)).toBe(15000)
    expect(markupAmount(40000, 32)).toBe(12800)
    expect(markupAmount(20000, 20)).toBe(4000)
  })
  it('половина копійки — від нуля', () => {
    expect(markupAmount(1, 50)).toBe(1)
    expect(markupAmount(33333, 15)).toBe(5000) // 49,9995 → 50,00
    expect(markupAmount(33333, 12.5)).toBe(4167)
    expect(markupAmount(-1, 50)).toBe(-1)
  })
  it('великі суми без похибки float', () => {
    expect(markupAmount(99_999_999_999, 999.99)).toBe(999_989_999_990)
  })
  it('запис без відсотка — 0', () => {
    expect(recordMarkup({ cost: 10000, percent: null })).toBe(0)
    expect(recordMarkup({ cost: 10000, percent: 25 })).toBe(2500)
  })
})

describe('показ відсотка', () => {
  it('без зайвих нулів', () => {
    expect(percentToInput(30)).toBe('30')
    expect(percentToInput(12.5)).toBe('12,5')
    expect(percentToInput(null)).toBe('')
    expect(formatMarkupPercent(7.25)).toBe('7,25 %')
  })
})

describe('гроші об’єкта: загальна сума не росте, заробіток — частина прибутку', () => {
  // приклад власника: 100 000; закупівля 20 000 → для клієнта 26 000; інші витрати 30 000
  const records = [
    { cost: 1_200_000, percent: 30 }, // 12 000 → 15 600
    { cost: 800_000, percent: null, qty: 40, unitPrice: 26_000 }, // 8 000 → 40 × 260 = 10 400
  ]
  it('100 000 лишається; прибуток 50 000, а не 56 000; заробіток 6 000; на роботу 74 000', () => {
    const m = activeObjectMoney({ total: 10_000_000, records, expenses: 3_000_000 })
    expect(m.total).toBe(10_000_000)
    expect(m.materials).toBe(2_000_000)
    expect(m.materialsPrice).toBe(2_600_000)
    expect(m.earnings).toBe(600_000)
    expect(m.workShare).toBe(7_400_000)
    expect(m.profit).toBe(5_000_000)
  })
  it('новий матеріал зменшує прибуток на закупівлю, загальна сума та сама', () => {
    const more = activeObjectMoney({
      total: 10_000_000,
      records: [...records, { cost: 100_000, percent: 30 }],
      expenses: 3_000_000,
    })
    expect(more.total).toBe(10_000_000)
    expect(more.profit).toBe(4_900_000)
    expect(more.earnings).toBe(630_000)
  })
  it('з підсумків бази — те саме', () => {
    const m = objectMoneyFromSummary({
      total: 10_000_000,
      materials: 2_000_000,
      expenses: 3_000_000,
      earnings: 600_000,
    })
    expect(m.profit).toBe(5_000_000)
    expect(m.workShare).toBe(7_400_000)
  })
  it('без загальної суми — прибутку й «на роботу» немає', () => {
    const m = activeObjectMoney({ total: null, records, expenses: 0 })
    expect(m.profit).toBeNull()
    expect(m.workShare).toBeNull()
    expect(m.earnings).toBe(600_000)
  })
})

describe('completedObjectMoney', () => {
  const base = {
    finalPrice: 10_000_000,
    finalMaterials: 1_800_000,
    finalExpenses: 3_000_000,
    finalEarnings: 540_000,
  }
  it('без виправлень — зафіксовані суми', () => {
    const m = completedObjectMoney({ ...base, fix: { price: 0, materials: 0, expenses: 0 } })
    expect(m.total).toBe(10_000_000)
    expect(m.profit).toBe(5_200_000)
    expect(m.materialsPrice).toBe(2_340_000)
    expect(m.workShare).toBe(7_660_000)
  })
  it('кількість після завершення: сума та сама, прибуток менший на закупівлю', () => {
    const m = completedObjectMoney({ ...base, fix: { price: 0, materials: -100_000, expenses: 0 } })
    expect(m.total).toBe(10_000_000)
    expect(m.materials).toBe(1_900_000)
    expect(m.profit).toBe(5_100_000)
    expect(m.earnings).toBe(540_000)
  })
  it('власник виправив загальну суму — разом і прибуток на ту саму різницю', () => {
    const m = completedObjectMoney({
      ...base,
      fix: { price: 500_000, materials: -100_000, expenses: 0 },
    })
    expect(m.total).toBe(10_500_000)
    expect(m.profit).toBe(5_600_000)
  })
  it('завершено без націнки (до 15.12) — заробіток 0', () => {
    const m = completedObjectMoney({
      ...base,
      finalEarnings: null,
      fix: { price: 0, materials: 0, expenses: 0 },
    })
    expect(m.earnings).toBe(0)
    expect(m.materialsPrice).toBe(1_800_000)
  })
})

describe('«Ціна для клієнта» за одиницю (20261215090000)', () => {
  it('кількість × ціна, до копійки як у базі', () => {
    expect(qtyTimesPrice(2, 8000)).toBe(16000)
    expect(qtyTimesPrice(2.5, 333)).toBe(833) // 8,325 → 8,33
    expect(qtyTimesPrice(0.333, 100)).toBe(33) // 0,333 → 0,33
    expect(qtyTimesPrice(1.005, 1000)).toBe(1005)
  })
  it('сума для клієнта й націнка запису в обох способах', () => {
    expect(recordClientAmount({ cost: 10000, percent: null, qty: 2, unitPrice: 8000 })).toBe(16000)
    expect(recordMarkup({ cost: 10000, percent: null, qty: 2, unitPrice: 8000 })).toBe(6000)
    expect(recordClientAmount({ cost: 5000, percent: 20 })).toBe(6000)
    expect(recordClientAmount({ cost: 5000, percent: null })).toBe(5000)
  })
  it('нижче собівартості — від’ємна націнка', () => {
    expect(recordMarkup({ cost: 6000, percent: null, qty: 1, unitPrice: 1000 })).toBe(-5000)
  })
  it('показаний відсоток — до десятих; собівартість 0 → немає', () => {
    expect(shownPercent(52000, 248000)).toBe(21)
    expect(shownPercent(12400, 67600)).toBe(18.3)
    expect(shownPercent(-5000, 6000)).toBe(-83.3)
    expect(shownPercent(100, 0)).toBeNull()
  })
  it('об’єкт: заробіток = Σ (для клієнта − собівартість) записів обох способів', () => {
    const m = activeObjectMoney({
      total: 1_000_000,
      records: [
        { cost: 18000, percent: null, qty: 3, unitPrice: 8000 }, // 240 − 180 = 60
        { cost: 6000, percent: null, qty: 1, unitPrice: 7000 }, // 70 − 60 = 10
        { cost: 6000, percent: null, qty: 1, unitPrice: 1000 }, // 10 − 60 = −50
      ],
      expenses: 0,
    })
    expect(m.earnings).toBe(2000)
    expect(m.materialsPrice).toBe(32000)
    expect(m.total).toBe(1_000_000)
    expect(m.profit).toBe(970_000)
  })
})
