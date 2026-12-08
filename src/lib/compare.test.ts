import { describe, expect, it } from 'vitest'
import {
  compareAmounts,
  compareMoney,
  monthLocative,
  monthName,
  periodLabel,
  previousMargin,
} from './compare'

const plain = (s: string) => s.replace(/[  ]/g, ' ')

describe('порівняння з попереднім місяцем — словами', () => {
  it('більше / менше — різниця, а не значення попереднього місяця', () => {
    // листопад 585 160 проти жовтня 544 750 → на 40 410 більше
    const up = compareMoney(58_516_000, 54_475_000, '2026-10', true)
    expect(plain(up.text)).toBe('На 40 410 грн більше, ніж у жовтні')
    expect(up.trend).toBe('up')
    // прибуток 42 417,10 проти 118 763,51 → на 76 346 менше (копійки лише в показі)
    const down = compareMoney(4_241_710, 11_876_351, '2026-10', true)
    expect(plain(down.text)).toBe('На 76 346 грн менше, ніж у жовтні')
    expect(down.trend).toBe('down')
  })

  it('однакові значення — «так само»; навіть 0,49 грн різниці — не «так само»', () => {
    expect(compareMoney(100_000, 100_000, '2026-10', true)).toEqual({
      text: 'Так само, як у жовтні',
      trend: 'same',
    })
    const small = compareMoney(100_049, 100_000, '2026-10', true)
    expect(small.trend).toBe('up')
    expect(small.text.replace(/[  ]/g, ' ')).toBe('На 0,49 грн більше, ніж у жовтні')
  })

  it('немає даних за попередній місяць — різницю не вигадуємо', () => {
    expect(compareMoney(5_000_000, 0, '2026-09', false)).toEqual({
      text: 'За вересень даних немає',
      trend: 'none',
    })
  })

  it('назва попереднього місяця — автоматично, з переходом через рік', () => {
    expect(plain(compareMoney(200, 100_000, '2025-12', true).text)).toBe(
      'На 998 грн менше, ніж у грудні',
    )
    expect(monthLocative('2026-02')).toBe('лютому')
    expect(monthName('2026-11')).toBe('листопад')
  })

  it("від'ємні значення: збиток зменшився — «більше»", () => {
    expect(plain(compareMoney(-100_000, -300_000, '2026-10', true).text)).toBe(
      'На 2 000 грн більше, ніж у жовтні',
    )
  })
})

describe('порівняння для довільного періоду й маржинальності («Фінанси»)', () => {
  const plain2 = (s: string) => s.replace(/[  ]/g, ' ')

  it('місяць → «у жовтні» / «за жовтень»; діапазон → «за дд.мм.рррр – дд.мм.рррр»', () => {
    expect(periodLabel({ from: '2026-10-01', to: '2026-10-31' })).toEqual({
      in: 'у жовтні',
      for: 'за жовтень',
    })
    expect(periodLabel({ from: '2026-10-30', to: '2026-11-09' })).toEqual({
      in: 'за 30.10.2026 – 09.11.2026',
      for: 'за 30.10.2026 – 09.11.2026',
    })
  })

  it('довільний період: різниця словами й «даних немає»', () => {
    const label = periodLabel({ from: '2026-10-30', to: '2026-11-09' })
    expect(plain2(compareAmounts(1_375_000, 1_000_000, label, true).text)).toBe(
      'На 3 750 грн більше, ніж за 30.10.2026 – 09.11.2026',
    )
    expect(compareAmounts(1, 0, label, false).text).toBe('За 30.10.2026 – 09.11.2026 даних немає')
  })

  it('маржинальність попереднього періоду', () => {
    const oct = periodLabel({ from: '2026-10-01', to: '2026-10-31' })
    expect(plain2(previousMargin(32.7, oct, true))).toBe('У жовтні — 32,7 %')
    expect(previousMargin(null, oct, true)).toBe('У жовтні — —')
    expect(previousMargin(32.7, oct, false)).toBe('За жовтень даних немає')
  })
})
