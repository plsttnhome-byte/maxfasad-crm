import { describe, expect, it } from 'vitest'
import { formatPercent, layerSegments, marginPercent } from './layers'

describe('layerSegments', () => {
  it('прибутковий об’єкт: шари в сумі дають рівно вартість робіт', () => {
    const r = layerSegments({ price: 10_000_000, materials: 2_145_000, expenses: 3_310_000 })
    expect(r.profit).toBe(4_545_000)
    expect(r.materialsPct).toBeCloseTo(21.45)
    expect(r.expensesPct).toBeCloseTo(33.1)
    expect(r.profitPct).toBeCloseTo(45.45)
    expect(r.materialsPct + r.expensesPct + r.profitPct).toBeCloseTo(100)
    expect(r.isLoss).toBe(false)
    expect(r.pricePct).toBeNull()
  })

  it('збитковий об’єкт: шкала = собівартість, видно межу ціни й частку збитку', () => {
    const r = layerSegments({ price: 6_400_000, materials: 2_000_000, expenses: 4_630_000 })
    expect(r.profit).toBe(-230_000)
    expect(r.isLoss).toBe(true)
    expect(r.materialsPct + r.expensesPct).toBeCloseTo(100)
    expect(r.profitPct).toBe(0)
    expect(r.pricePct).toBeCloseTo((6_400_000 / 6_630_000) * 100)
    expect(r.lossPct).toBeCloseTo((230_000 / 6_630_000) * 100)
    expect((r.pricePct ?? 0) + r.lossPct).toBeCloseTo(100)
  })

  it('без вартості робіт показує лише витрати', () => {
    const r = layerSegments({ price: null, materials: 100, expenses: 300 })
    expect(r.profit).toBeNull()
    expect(r.materialsPct).toBeCloseTo(25)
    expect(r.expensesPct).toBeCloseTo(75)
    expect(r.isLoss).toBe(false)
  })

  it('порожній об’єкт не ділить на нуль', () => {
    const r = layerSegments({ price: 0, materials: 0, expenses: 0 })
    expect(r).toMatchObject({ materialsPct: 0, expensesPct: 0, profitPct: 0, profit: 0 })
    const withPrice = layerSegments({ price: 500_000, materials: 0, expenses: 0 })
    expect(withPrice.profitPct).toBe(100)
  })
})

describe('маржа', () => {
  it('округлює до 0,1 %, половина — від нуля', () => {
    expect(marginPercent(9_525_000, 10_000_000)).toBe(95.3)
    expect(marginPercent(9_835_000, 10_000_000)).toBe(98.4)
    expect(marginPercent(-230_000, 6_400_000)).toBe(-3.6)
    expect(marginPercent(100_000, 375_000)).toBe(26.7)
  })

  it('без ціни або з нулем дає «—»', () => {
    expect(marginPercent(100, 0)).toBeNull()
    expect(marginPercent(null, 100)).toBeNull()
    expect(formatPercent(null)).toBe('—')
    expect(formatPercent(45.5).replace(/\s/g, ' ')).toBe('45,5 %')
    expect(formatPercent(-3.6).replace(/\s/g, ' ')).toBe('−3,6 %')
  })
})
