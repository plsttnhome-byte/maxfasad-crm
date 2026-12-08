import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FinancePage } from './finance/finance-page'

/**
 * Понад 1 000 операцій: «сервер» віддає не більше 1 000 рядків за запит (як PostgREST),
 * тож без посторінкового завантаження підсумки були б неповні.
 */
const N = 2537
const OPS = Array.from({ length: N }, (_, i) => ({
  kind: i % 2 === 0 ? 'payment' : 'expense',
  id: `op-${String(i).padStart(5, '0')}`,
  date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
  happened_at: `2026-11-01T10:00:00.${String(i).padStart(6, '0')}+00:00`,
  cancelled_at: null,
  cancel_reason: '',
  object_id: i % 2 === 0 ? 'C' : null,
  object_address: i % 2 === 0 ? 'вул. Велика 1' : null,
  party_name: null,
  category_id: i % 2 === 0 ? null : 'ads',
  category_name: i % 2 === 0 ? null : 'Реклама',
  category_key: i % 2 === 0 ? null : 'ads',
  item_id: null,
  item_name: null,
  qty: null,
  title: '',
  comment: '',
  money_in: i % 2 === 0 ? 10 : 0, // 1 269 оплат × 10 = 12 690
  money_out: i % 2 === 0 ? 0 : 1, // 1 268 витрат × 1 = 1 268
  stock_in: 0,
  stock_out_objects: 0,
  stock_out_sales: 0,
  profit: i % 2 === 0 ? 0 : -1,
  revenue: 0,
  source_table: null,
  source_id: null,
  old_value: null,
  new_value: null,
}))
const MAX_ROWS = 1000
const ranges: [number, number][] = []

function table(name: string) {
  let range: [number, number] | null = null
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'eq', 'gte', 'lte', 'in', 'is', 'not', 'limit']) {
    chain[m] = () => chain
  }
  chain.range = (a: number, b: number) => {
    range = [a, b]
    if (name === 'v_operations') ranges.push([a, b])
    return chain
  }
  chain.then = (resolve: (x: unknown) => void) => {
    const all: unknown[] = name === 'v_operations' ? OPS : []
    const [a, b] = range ?? [0, all.length - 1]
    const end = Math.min(b, a + MAX_ROWS - 1)
    resolve({ data: all.slice(a, end + 1), error: null, count: all.length })
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name) }),
}))

beforeEach(() => {
  ranges.length = 0
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
})
afterEach(() => vi.useRealTimers())

function wrap(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance" element={<FinancePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const money = (s: string) => new RegExp(`^${s.replace(/ /g, '\\s')} грн$`)

describe('фінанси з понад 1 000 операцій', () => {
  it('огляд: суми з усіх 2 537 рядків (3 сторінки)', async () => {
    wrap('/finance?m=2026-11')
    const cash = await screen.findByRole('region', { name: 'Гроші' })
    expect(within(cash).getAllByText(money('12 690')).length).toBeGreaterThanOrEqual(1)
    expect(within(cash).getAllByText(money('1 268')).length).toBeGreaterThanOrEqual(1)
    // прибуток −1 268
    const profit = screen.getByRole('region', { name: 'Прибуток бізнесу' })
    expect(within(profit).getAllByText(money('−1 268')).length).toBeGreaterThanOrEqual(1)
    expect(ranges.map((r) => r[0])).toEqual([0, 1000, 2000])
  })

  it('операції: у списку всі 2 537, без дублікатів', async () => {
    wrap('/finance?tab=operations&m=2026-11')
    expect(await screen.findByText(`Операцій: ${N}`)).toBeInTheDocument()
    // рендер 2 537 рядків — повільний на завантаженій машині; логіка перевірки та сама
  }, 20_000)
})
