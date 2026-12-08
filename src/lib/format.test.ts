import { describe, expect, it } from 'vitest'
import {
  formatDate,
  formatMoney,
  formatPrice,
  formatPriceShort,
  formatMoneyExact,
  hasRoundingGap,
  shownKopecks,
  formatSignedMoney,
  parseMoney,
  todayKyiv,
} from './format'
import { lineTotalKopecks } from './calc/stock'

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('formatMoney', () => {
  it('показує цілі гривні з пробілами між тисячами (копійки — лише в розрахунках)', () => {
    expect(plain(formatMoney(10_000_000))).toBe('100 000 грн')
    expect(plain(formatMoney(7_974_000))).toBe('79 740 грн')
    expect(plain(formatMoney(790_451))).toBe('7 905 грн')
    expect(plain(formatMoney(58_516_000))).toBe('585 160 грн')
    expect(plain(formatMoney(120_050))).toBe('1 201 грн') // половина — від нуля
    expect(plain(formatMoney(120_049))).toBe('1 200 грн')
    expect(formatMoney(0)).toBe('0 грн')
  })

  it('знак — за точним значенням: збиток 0,40 грн — «−0,40 грн», не «0 грн»', () => {
    expect(plain(formatSignedMoney(-40, 'always'))).toBe('−0,40 грн')
    expect(plain(formatSignedMoney(40, 'always'))).toBe('+0,40 грн')
    expect(plain(formatSignedMoney(-50, 'always'))).toBe('−0,50 грн')
    expect(plain(formatSignedMoney(-150, 'always'))).toBe('−2 грн')
    expect(plain(formatSignedMoney(0, 'always'))).toBe('0 грн')
    expect(plain(formatSignedMoney(-398_233))).toBe('−3 982 грн')
    expect(plain(formatSignedMoney(90_000, 'always'))).toBe('+900 грн')
    // точна сума — картка операції, історія
    expect(plain(formatSignedMoney(125_050, 'always', true))).toBe('+1 250,50 грн')
  })

  it('звичайні суми — цілі гривні: 800,01 → 800; 1 250,50 → 1 251; 266,67 → 267; 99,99 → 100', () => {
    expect(plain(formatMoney(80_001))).toBe('800 грн')
    expect(plain(formatMoney(125_050))).toBe('1 251 грн')
    expect(plain(formatMoney(26_667))).toBe('267 грн')
    expect(plain(formatMoney(9_999))).toBe('100 грн')
    expect(plain(formatMoney(0))).toBe('0 грн')
  })

  it('ненульова сума менше 1 грн — з копійками, а не «0 грн»', () => {
    expect(plain(formatMoney(40))).toBe('0,40 грн')
    expect(plain(formatMoney(-40))).toMatch(/^[-−]0,40 грн$/)
    expect(plain(formatMoney(99))).toBe('0,99 грн')
    expect(plain(formatMoney(1))).toBe('0,01 грн')
    expect(plain(formatMoney(100))).toBe('1 грн')
  })
})

describe('parseMoney', () => {
  it('розбирає звичні формати введення в копійки', () => {
    expect(parseMoney('1 200,50')).toBe(120_050)
    expect(parseMoney('1200.5')).toBe(120_050)
    expect(parseMoney('1\u00a0200')).toBe(120_000)
    expect(parseMoney('0,01')).toBe(1)
    expect(parseMoney('30000')).toBe(3_000_000)
  })

  it('відхиляє некоректні значення', () => {
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('-5')).toBeNull()
    expect(parseMoney('1,234')).toBeNull()
    expect(parseMoney('abc')).toBeNull()
    expect(parseMoney('1,2,3')).toBeNull()
  })

  it('не має похибок float', () => {
    expect(parseMoney('0,1')! + parseMoney('0,2')!).toBe(30)
  })
})

describe('formatDate', () => {
  it('показує ділову дату у форматі дд.мм.рррр без зсуву', () => {
    expect(formatDate('2026-03-31')).toBe('31.03.2026')
    expect(formatDate('2026-01-01')).toBe('01.01.2026')
  })
})

describe('todayKyiv', () => {
  it('рахує дату за київським часом', () => {
    // 22:30 UTC 31 березня = вже 1 квітня в Києві (UTC+3 влітку)
    expect(todayKyiv(new Date('2026-03-31T22:30:00Z'))).toBe('2026-04-01')
  })
})

describe('formatSignedMoney', () => {
  it('ставить типографський мінус і плюс за потреби', () => {
    expect(plain(formatSignedMoney(-230_000))).toBe('−2 300 грн')
    expect(plain(formatSignedMoney(4_545_000))).toBe('45 450 грн')
    expect(plain(formatSignedMoney(4_545_000, 'always'))).toBe('+45 450 грн')
    expect(plain(formatSignedMoney(-150_000, 'never'))).toBe('1 500 грн')
    expect(formatSignedMoney(0, 'always')).toBe('0 грн')
  })
})

describe('formatPrice — точна ціна для розрахунків (як у базі, до 4 знаків)', () => {
  it('без зайвих нулів; дробові — як збережено', () => {
    expect(plain(formatPrice(800))).toBe('800 грн')
    expect(plain(formatPrice('300.0000'))).toBe('300 грн')
    expect(plain(formatPrice(266.6667))).toBe('266,6667 грн')
    expect(plain(formatPrice('266.6667'))).toBe('266,6667 грн')
    expect(plain(formatPrice(12.5))).toBe('12,5 грн')
    expect(plain(formatPrice('12.50'))).toBe('12,5 грн')
    expect(plain(formatPrice(1234.5))).toBe('1 234,5 грн')
    expect(plain(formatPrice(33.3333))).toBe('33,3333 грн')
    expect(plain(formatPrice(0.04))).toBe('0,04 грн')
    expect(plain(formatPrice(null))).toBe('0 грн')
  })

  it('розрахунок сходиться із сумою: 3 × 33,3333 = 100 грн', () => {
    const total = lineTotalKopecks('3', '33.3333')
    expect(total).toBe(10_000)
    expect(`3 × ${plain(formatPrice(33.3333))} = ${plain(formatMoney(total))}`).toBe(
      '3 × 33,3333 грн = 100 грн',
    )
  })
})

describe('formatPriceShort — довідкова ціна до десятих', () => {
  it('800 → 800; 12,50 → 12,5; 266,67 → 266,7; 266,00 → 266', () => {
    expect(plain(formatPriceShort(800))).toBe('800 грн')
    expect(plain(formatPriceShort('12.50'))).toBe('12,5 грн')
    expect(plain(formatPriceShort(266.67))).toBe('266,7 грн')
    expect(plain(formatPriceShort('266.6667'))).toBe('266,7 грн')
    expect(plain(formatPriceShort('266.00'))).toBe('266 грн')
    expect(plain(formatPriceShort(1234.56))).toBe('1 234,6 грн')
    expect(plain(formatPriceShort(99.96))).toBe('100 грн')
  })

  it('менше 1 грн — до копійок, щоб не показати «0»', () => {
    expect(plain(formatPriceShort(0.04))).toBe('0,04 грн')
    expect(plain(formatPriceShort(0.5))).toBe('0,5 грн')
    expect(plain(formatPriceShort(0.456))).toBe('0,46 грн')
    expect(plain(formatPriceShort(null))).toBe('0 грн')
  })

  it('приклад: 2 × 300 + 1 × 200 = 800 грн → собівартість од. 266,7 грн (точна — 266,6667)', () => {
    const avg = Math.round((800 / 3) * 10_000) / 10_000 // як у базі: round(800 / 3, 4)
    expect(plain(formatPriceShort(avg))).toBe('266,7 грн')
    expect(plain(formatPrice(avg))).toBe('266,6667 грн')
  })
})

describe('formatMoneyExact — сума до копійки лише в рядках розрахунку', () => {
  it('копійки видно, «,00» — ні', () => {
    expect(plain(formatMoneyExact(3333))).toBe('33,33 грн')
    expect(plain(formatMoneyExact(30_000))).toBe('300 грн')
    expect(plain(formatMoneyExact(123_450))).toBe('1 234,50 грн')
    expect(plain(formatMoneyExact(0))).toBe('0 грн')
    // звичайна сума в інтерфейсі — як і раніше, цілими гривнями
    expect(plain(formatMoney(3333))).toBe('33 грн')
  })
})

describe('розбіжність підсумку через округлення', () => {
  it('показані частини — як показує formatMoney', () => {
    expect(shownKopecks(26_667)).toBe(26_700)
    expect(shownKopecks(40)).toBe(40) // менше 1 грн — як є
    expect(shownKopecks(-150)).toBe(-200)
  })
  it('три рядки по 0,50 → разом 1,50: показано 0,50 + 0,50 + 0,50 і «2 грн» — пояснити', () => {
    expect(hasRoundingGap([50, 50, 50], 150)).toBe(true)
  })
  it('266,67 + 133,33 = 400: показано 267 + 133 = 400 — розбіжності немає', () => {
    expect(hasRoundingGap([26_667, 13_333], 40_000)).toBe(false)
  })
  it('100,50 + 100,50 = 201: показано 101 + 101 = 202 ≠ 201 — пояснити', () => {
    expect(hasRoundingGap([10_050, 10_050], 20_100)).toBe(true)
  })
  it('з віднятими частинами: 1 000 − 333,33 − 333,33 = 333,34 → 1 000 − 333 − 333 = 334 ≠ 333', () => {
    expect(hasRoundingGap([100_000, -33_333, -33_333], 33_334)).toBe(true)
  })
})
