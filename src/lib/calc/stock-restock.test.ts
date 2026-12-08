import { describe, expect, it } from 'vitest'
import { fifoTake, isLowStock, layersWithOwn, replenishQty, unitPriceOf } from './stock'

describe('isLowStock — «Потрібно поповнити»: одне правило залишок ≤ мінімум', () => {
  it('мінімум 10 м²: 12 — ні; рівно 10 — так; 9 — так', () => {
    expect(isLowStock({ stock_qty: 12, min_stock: 10 })).toBe(false)
    expect(isLowStock({ stock_qty: 10, min_stock: 10 })).toBe(true)
    expect(isLowStock({ stock_qty: 9, min_stock: 10 })).toBe(true)
  })
  it('дробові, нуль і без мінімуму', () => {
    expect(isLowStock({ stock_qty: 2.501, min_stock: 2.5 })).toBe(false)
    expect(isLowStock({ stock_qty: 2.5, min_stock: 2.5 })).toBe(true)
    expect(isLowStock({ stock_qty: 0, min_stock: 10 })).toBe(true)
    expect(isLowStock({ stock_qty: 0, min_stock: null })).toBe(false)
  })
  it('скільки докупити: вище — 0, рівно — 0 («на мінімумі»), нижче — різниця', () => {
    expect(replenishQty({ stock_qty: 12, min_stock: 10 })).toBe(0)
    expect(replenishQty({ stock_qty: 10, min_stock: 10 })).toBe(0)
    expect(replenishQty({ stock_qty: 9, min_stock: 10 })).toBe(1)
  })
})

describe('fifoTake — ціна списання за FIFO у формі (як recost_item)', () => {
  const layers = [
    { remaining_qty: 5, remaining_value: 500 },
    { remaining_qty: 10, remaining_value: 1200 },
  ]
  it('одна партія: найстаріша першою', () => {
    const r = fifoTake(layers, '3')
    expect(r).toMatchObject({ kopecks: 30000, enough: true })
    expect(r.lines.map((l) => [l.qty, l.kopecks])).toEqual([[3, 30000]])
  })
  it('кілька партій: уся перша (уся її вартість) + частина другої', () => {
    const r = fifoTake(layers, '7')
    expect(r.lines.map((l) => [l.qty, l.kopecks])).toEqual([
      [5, 50000],
      [2, 24000],
    ])
    expect(r.kopecks).toBe(74000)
  })
  it('частина партії — round(взято × вартість / кількість, 2), половина від нуля', () => {
    // 1 з 3 одиниць вартістю 100 грн → 33,33; 2 з 3 → 66,67
    expect(fifoTake([{ remaining_qty: 3, remaining_value: 100 }], '1').kopecks).toBe(3333)
    expect(fifoTake([{ remaining_qty: 3, remaining_value: 100 }], '2').kopecks).toBe(6667)
    expect(fifoTake([{ remaining_qty: '0.003', remaining_value: '0.01' }], '0.001').kopecks).toBe(0)
  })
  it('порожні партії пропускаються; не вистачає — enough = false', () => {
    const r = fifoTake([{ remaining_qty: 0, remaining_value: 0 }, ...layers], '20')
    expect(r.enough).toBe(false)
    expect(r.kopecks).toBe(170000)
  })
})

describe('unitPriceOf — ціна одиниці з суми', () => {
  it('300 грн / 3 = 100; 740 грн / 7 = 105,7143; кількість 0 — немає ціни', () => {
    expect(unitPriceOf(30000, 3)).toBe(100)
    expect(unitPriceOf(74000, '7')).toBe(105.7143)
    expect(unitPriceOf(100, 0)).toBeNull()
  })
})

describe('layersWithOwn — автоматична ціна під час зміни коригування', () => {
  const p1 = { id: 'p1', date: '2026-12-01', seq: 1 }
  const p2 = { id: 'p2', date: '2026-12-02', seq: 2 }
  it('взяте коригуванням повертається у свою партію; порядок — найстаріша перша', () => {
    // коригування взяло 3 з першої (300 грн); у першій лишилось 2 (200), друга ціла
    const pool = layersWithOwn(
      [
        { ...p2, remaining_qty: 10, remaining_value: 1200 },
        { ...p1, remaining_qty: 2, remaining_value: 200 },
      ],
      [{ qty: 3, value: 300, layer: p1 }],
    )
    expect(pool.map((l) => [l.id, l.remaining_qty, l.remaining_value])).toEqual([
      ['p1', '5.000', '500.00'],
      ['p2', 10, 1200],
    ])
    // та сама кількість — та сама ціна, що була (3 × 100); більша — далі з наступної партії
    expect(fifoTake(pool, '3').kopecks).toBe(30000)
    expect(fifoTake(pool, '7').kopecks).toBe(74000)
  })
  it('партія, яку коригування забрало повністю, теж повертається', () => {
    const pool = layersWithOwn(
      [{ ...p2, remaining_qty: 10, remaining_value: 1200 }],
      [
        { qty: 5, value: 500, layer: p1 },
        { qty: 1, value: 120, layer: p2 },
      ],
    )
    expect(pool.map((l) => [l.id, l.remaining_qty])).toEqual([
      ['p1', '5.000'],
      ['p2', '11.000'],
    ])
    expect(fifoTake(pool, '6').kopecks).toBe(62000)
  })
  it('ручна ціна → повернення автоматичної: різниця, знята з решти партій, повертається', () => {
    // 10 × 100 і 10 × 120; списання 3 за ручною ціною 110 (330): FIFO взяло 3 × 100 = 300,
    // різницю 30 база зняла з решти партій (−11,05 і −18,95)
    const pool = layersWithOwn(
      [
        { ...p1, remaining_qty: 7, remaining_value: '688.95' },
        { ...p2, remaining_qty: 10, remaining_value: '1181.05' },
      ],
      [{ qty: 3, value: 300, layer: p1 }],
      [
        { layer_id: 'p1', amount: '-11.05' },
        { layer_id: 'p2', amount: -18.95 },
      ],
    )
    expect(pool.map((l) => [l.id, l.remaining_qty, l.remaining_value])).toEqual([
      ['p1', '10.000', '1000.00'],
      ['p2', 10, '1200.00'],
    ])
    // автоматична ціна знову точна: 3 → 300, 4 → 400, 12 → 10 × 100 + 2 × 120
    expect(fifoTake(pool, '3').kopecks).toBe(30000)
    expect(fifoTake(pool, '4').kopecks).toBe(40000)
    expect(fifoTake(pool, '12').kopecks).toBe(124000)
  })
  it('частка вичерпаної партії не повертається (її порахує база)', () => {
    const pool = layersWithOwn(
      [{ ...p2, remaining_qty: 10, remaining_value: '1190.00' }],
      [],
      [
        { layer_id: 'gone', amount: -5 },
        { layer_id: 'p2', amount: -10 },
      ],
    )
    expect(pool.map((l) => [l.id, l.remaining_value])).toEqual([['p2', '1200.00']])
  })
})
