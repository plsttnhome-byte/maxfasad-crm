import { describe, expect, it } from 'vitest'
import { lineTotalKopecks } from './stock'
import { saleMargin, splitReceived } from './sale'

const line = (qty: string, price: string) => ({ qty, listAmount: lineTotalKopecks(qty, price) })

describe('розподіл «Фактично отримано» (як у save_sale)', () => {
  it('A: без знижки — кожен рядок отримує свою суму', () => {
    expect(splitReceived([line('5', '750')], 375_000)).toEqual([375_000])
    expect(saleMargin(375_000 - 275_000, 375_000)).toBe(26.7)
  })

  it('B: 3 750 + 800, отримано 4 400 → 3 626,37 + 773,63', () => {
    const parts = splitReceived([line('5', '750'), line('1', '800')], 440_000)
    expect(parts).toEqual([362_637, 77_363])
    expect(parts.reduce((a, b) => a + b, 0)).toBe(440_000)
    expect(saleMargin(440_000 - 339_000, 440_000)).toBe(23)
  })

  it('рівні частки — копійка рядкам, що йдуть раніше', () => {
    expect(splitReceived([line('1', '0'), line('1', '0'), line('1', '0')], 10_001)).toEqual([
      3_334, 3_334, 3_333,
    ])
  })

  it('прайс разом 0 — пропорційно кількості', () => {
    expect(splitReceived([line('1', '0'), line('3', '0')], 10_000)).toEqual([2_500, 7_500])
    expect(splitReceived([line('0.5', '0'), line('1.5', '0')], 101)).toEqual([25, 76])
  })

  it('отримано 0 і отримано більше за прайс', () => {
    expect(splitReceived([line('2', '10')], 0)).toEqual([0])
    expect(splitReceived([line('1', '50'), line('1', '50')], 12_000)).toEqual([6_000, 6_000])
    expect(saleMargin(-200, 0)).toBeNull()
  })

  it('дробові кількості й ціни: Σ завжди = отримано', () => {
    const lines = [line('0.125', '150.5'), line('2.333', '19.99'), line('3', '33.3333')]
    expect(lines.map((l) => l.listAmount)).toEqual([1_881, 4_664, 10_000])
    for (const received of [0, 1, 16_544, 16_545, 99_999, 1_234_567]) {
      const parts = splitReceived(lines, received)
      expect(parts.reduce((a, b) => a + b, 0)).toBe(received)
      expect(parts.every((p) => p >= 0)).toBe(true)
    }
  })
})
