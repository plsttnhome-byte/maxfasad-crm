import { describe, expect, it, vi } from 'vitest'
import { fetchAllPages, type PageResult } from './paging'

type Row = { kind: string; id: string; amount: number }
const key = (r: Row) => `${r.kind}:${r.id}`

/** Сервер PostgREST: віддає не більше `maxRows` рядків на запит, рахує точну кількість. */
function server(rows: Row[], maxRows: number, hooks: { beforePage?: (n: number) => void } = {}) {
  let calls = 0
  const page = vi.fn((from: number, to: number): Promise<PageResult<Row>> => {
    hooks.beforePage?.(calls)
    calls += 1
    const end = Math.min(to, from + maxRows - 1)
    return Promise.resolve({ data: rows.slice(from, end + 1), error: null, count: rows.length })
  })
  return page
}

const make = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    kind: i % 3 === 0 ? 'payment' : 'expense',
    id: `r${String(i).padStart(5, '0')}`,
    amount: i + 1,
  }))

const sum = (rows: Row[]) => rows.reduce((s, r) => s + r.amount, 0)

describe('посторінкове завантаження (понад 1 000 рядків)', () => {
  it('2 537 рядків: усі, без пропусків і дублікатів, у порядку сервера', async () => {
    const rows = make(2537)
    const page = server(rows, 1000)
    const got = await fetchAllPages(page, key)
    expect(got).toHaveLength(2537)
    expect(new Set(got.map(key)).size).toBe(2537)
    expect(got).toEqual(rows)
    expect(sum(got)).toBe(sum(rows))
    expect(page).toHaveBeenCalledTimes(3)
    expect(page.mock.calls.map((c) => c[0])).toEqual([0, 1000, 2000])
  })

  it('рівно 1 000 і рівно 2 000 — без зайвого порожнього запиту й без втрат', async () => {
    for (const n of [1000, 2000]) {
      const page = server(make(n), 1000)
      expect(await fetchAllPages(page, key)).toHaveLength(n)
      expect(page).toHaveBeenCalledTimes(n / 1000)
    }
  })

  it('сервер віддає менше за розмір сторінки (max_rows = 500) — все одно все', async () => {
    const rows = make(1234)
    const page = server(rows, 500)
    const got = await fetchAllPages(page, key)
    expect(got).toEqual(rows)
    expect(page.mock.calls.map((c) => c[0])).toEqual([0, 500, 1000])
  })

  it('0 рядків і менше за сторінку', async () => {
    expect(await fetchAllPages(server([], 1000), key)).toEqual([])
    expect(await fetchAllPages(server(make(7), 1000), key)).toHaveLength(7)
  })

  it('новий запис під час завантаження зсуває сторінки: повтор — без дублікатів і пропусків', async () => {
    const rows = make(1500)
    let inserted = false
    const page = server(rows, 1000, {
      beforePage: (n) => {
        // після першої сторінки на початок списку додається новий запис (новіший за всі)
        if (n === 1 && !inserted) {
          rows.unshift({ kind: 'payment', id: 'new', amount: 1_000_000 })
          inserted = true
        }
      },
    })
    const got = await fetchAllPages(page, key)
    expect(got).toHaveLength(1501)
    expect(new Set(got.map(key)).size).toBe(1501)
    expect(sum(got)).toBe(sum(rows))
    expect(page.mock.calls.length).toBeGreaterThan(2) // було повторне завантаження
  })

  it('дані постійно змінюються — зрозуміла помилка замість неповних сум', async () => {
    const rows = make(1200)
    let n = 0
    const page = server(rows, 1000, {
      beforePage: () => rows.unshift({ kind: 'expense', id: `x${n++}`, amount: 1 }),
    })
    await expect(fetchAllPages(page, key)).rejects.toThrow('Оновіть сторінку')
  })

  it('помилка бази передається далі', async () => {
    const page = () => Promise.resolve({ data: null, error: new Error('boom'), count: null })
    await expect(fetchAllPages(page, key)).rejects.toThrow('boom')
  })
})
