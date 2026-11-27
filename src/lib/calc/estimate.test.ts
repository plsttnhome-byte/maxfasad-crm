import { describe, expect, it } from 'vitest'
import {
  deviationOf,
  estimateLineKopecks,
  oneTimeKey,
  planFactTotals,
  prepareCopy,
  type SourceLine,
} from './estimate'

describe('сума рядка кошторису', () => {
  it('кількість × ціна з округленням до копійки, як у базі', () => {
    expect(estimateLineKopecks('12.5', '340.4')).toBe(425_500)
    expect(estimateLineKopecks('3', '0.33')).toBe(99)
    expect(estimateLineKopecks('4', '550')).toBe(220_000)
    expect(estimateLineKopecks('1', '13.335')).toBe(1_334) // половина — від нуля, як round() у PostgreSQL
    expect(estimateLineKopecks(null, '1')).toBe(0)
  })
})

describe('разова категорія: ключ зіставлення', () => {
  it('як у v_object_plan_vs_fact: пробіли й регістр не важливі', () => {
    expect(oneTimeKey('  Риштування   Б ')).toBe('once:риштування б')
    expect(oneTimeKey('РИШТУВАННЯ  Б')).toBe(oneTimeKey('риштування б'))
    expect(oneTimeKey('Вивіз сміття')).not.toBe(oneTimeKey('Вивіз'))
  })
})

describe('відхилення плану від факту', () => {
  it('перевитрата, економія, як у плані, не було в плані, ще немає факту', () => {
    expect(deviationOf(100_000, 120_000, false)).toEqual({ state: 'over', amount: 20_000 })
    expect(deviationOf(220_000, 110_000, true)).toEqual({ state: 'saving', amount: 110_000 })
    expect(deviationOf(100, 100, false)).toEqual({ state: 'equal', amount: 0 })
    expect(deviationOf(null, 90_000, false)).toEqual({ state: 'unplanned', amount: 90_000 })
    expect(deviationOf(70_000, null, false)).toEqual({ state: 'no-fact', amount: 70_000 })
    // завершений об'єкт: план без факту — уся сума економія
    expect(deviationOf(70_000, null, true)).toEqual({ state: 'saving', amount: 70_000 })
  })

  it('E: план 4 200 → 95 800; факт 3 100 → 96 900', () => {
    const rows = [
      { planK: 220_000, factK: 110_000 }, // штукатурка
      { planK: 100_000, factK: 80_000 }, // оренда
      { planK: 100_000, factK: 120_000 }, // транспорт
    ]
    expect(planFactTotals(rows, 10_000_000)).toEqual({
      planCost: 420_000,
      factCost: 310_000,
      planProfit: 9_580_000,
      factProfit: 9_690_000,
    })
    expect(planFactTotals(rows, null).planProfit).toBeNull()
  })
})

describe('копіювання кошторису', () => {
  const line = (over: Partial<SourceLine>): SourceLine => ({
    section: 'client',
    sort: 0,
    name: '',
    unit: '',
    qty: null,
    price: null,
    item_id: null,
    category_id: null,
    amount: 0,
    ...over,
  })

  it('ціна матеріалу — з поточного складу; архівні товари й приховані категорії пропускаються', () => {
    const { rows, skipped } = prepareCopy(
      [
        line({
          section: 'client',
          name: 'Утеплення',
          unit: 'м²',
          qty: 10,
          price: 300,
          amount: 3000,
        }),
        line({ section: 'material', sort: 1, item_id: 'plaster', qty: 4, price: 500 }),
        line({ section: 'material', sort: 2, item_id: 'old', qty: 1, price: 10 }),
        line({ section: 'material', sort: 3, item_id: 'new', qty: 1, price: 77 }),
        line({ section: 'expense', category_id: 'rent', amount: 1000 }),
        line({ section: 'expense', category_id: 'hidden', amount: 50 }),
        line({ section: 'expense', name: 'Риштування', amount: 3000 }),
      ],
      [
        { id: 'plaster', name: 'Штукатурка', archived_at: null, avg_cost: 550 },
        { id: 'old', name: 'Старий', archived_at: '2026-11-01T00:00:00Z', avg_cost: 10 },
        { id: 'new', name: 'Новий', archived_at: null, avg_cost: null },
      ],
      [
        { id: 'rent', name: 'Оренда', is_hidden: false },
        { id: 'hidden', name: 'Стара категорія', is_hidden: true },
      ],
    )
    expect(rows.map((r) => r.section)).toEqual([
      'client',
      'material',
      'material',
      'expense',
      'expense',
    ])
    expect(rows[1]?.price).toBe(550) // поточна собівартість, не 500
    expect(rows[2]?.price).toBe(77) // без закупівель — ціна з копійованого рядка
    expect(rows[4]).toMatchObject({ category_id: null, name: 'Риштування', amount: 3000 })
    expect(skipped).toEqual(['товар «Старий» (в архіві)', 'категорія «Стара категорія» (схована)'])
    // дату погодження не копіюємо: у рядках її немає взагалі
    expect(Object.keys(rows[0] ?? {})).not.toContain('estimate_approved_at')
  })
})
