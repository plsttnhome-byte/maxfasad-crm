import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PurchaseFormSheet } from './stock/purchase-form'
import { UsageFormSheet } from './stock/usage-form'

const rpc = vi.fn()

const item = (id: string, name: string, qty: number, last: number | null) => ({
  id,
  name,
  unit_id: 'u1',
  unit: { name: 'мішок' },
  group_name: '',
  stock_qty: qty,
  stock_value: qty * (last ?? 0),
  avg_cost: last,
  last_purchase_price: last,
  min_stock: null,
  default_sale_price: null,
  notes: '',
  archived_at: null,
})

const ITEMS = [
  item('glue', 'Клей', 64, 290),
  item('mesh', 'Сітка', 4, 50),
  item('new', 'Новий товар', 0, null),
]
const OBJECTS = [
  {
    id: 'obj-1',
    address: 'вул. Шевченка 12',
    client_name: 'Петро',
    price: 100000,
    total_price: 100000,
    cost_total: 0,
    materials_total: 0,
    expenses_total: 0,
    archived_at: null,
    completed_at: null,
  },
]

function table(name: string) {
  const data = name === 'items' ? ITEMS : name === 'v_object_summary' ? OBJECTS : []
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'eq', 'is', 'in', 'limit', 'range']) chain[m] = () => chain
  chain.then = (resolve: (x: unknown) => void) => resolve({ data, error: null, count: data.length })
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({
    from: (name: string) => table(name),
    rpc: (fn: string, args: unknown) => {
      rpc(fn, args)
      return Promise.resolve({ data: 'new-id', error: null })
    },
  }),
}))

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
  return {
    rerender: (next: ReactNode) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <MemoryRouter>{next}</MemoryRouter>
        </QueryClientProvider>,
      ),
  }
}

const price = () => screen.getByLabelText(/^Ціна за/)
const chooseItem = (id: string) =>
  fireEvent.change(screen.getByLabelText('Товар'), { target: { value: id } })

beforeEach(() => rpc.mockReset())

describe('Закупівля: ціна лише з останньої закупівлі САМЕ вибраного товару', () => {
  it('товар із закупівлями — його ціна й підказка про джерело', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} itemId="glue" />)
    await waitFor(() => expect(price()).toHaveValue('290'))
    expect(screen.getByText(/Ціна з останньої закупівлі цього товару/)).toBeInTheDocument()
  })

  it('новий товар без закупівель — поле порожнє, а не ціна попереднього товару', async () => {
    // та сама форма спершу була створена для «Клею» (як у формі «На об'єкт»), потім відкрита для нового
    const view = wrap(<PurchaseFormSheet open={false} onOpenChange={() => {}} itemId="glue" />)
    view.rerender(<PurchaseFormSheet open onOpenChange={() => {}} itemId="new" />)
    expect(await screen.findByText(/Закупівель цього товару ще не було/)).toBeInTheDocument()
    expect(price()).toHaveValue('')
  })

  it('зміна товару оновлює підставлену ціну або очищає її', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} itemId="glue" />)
    await waitFor(() => expect(price()).toHaveValue('290'))
    chooseItem('mesh')
    await waitFor(() => expect(price()).toHaveValue('50'))
    chooseItem('new')
    await waitFor(() => expect(price()).toHaveValue(''))
    chooseItem('glue')
    await waitFor(() => expect(price()).toHaveValue('290'))
  })

  it('ціна, введена вручну, при зміні товару не замінюється', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} itemId="glue" />)
    await waitFor(() => expect(price()).toHaveValue('290'))
    fireEvent.change(price(), { target: { value: '305' } })
    chooseItem('mesh')
    await waitFor(() => expect(screen.getByLabelText('Товар')).toHaveValue('mesh'))
    expect(price()).toHaveValue('305')
    expect(screen.queryByText(/Ціна з останньої закупівлі цього товару/)).not.toBeInTheDocument()
  })
})

describe("«На об'єкт» → новий товар → «Додати закупівлю»", () => {
  it('кількість не підставляється сама; закупівля нового товару — без чужої ціни', async () => {
    wrap(<UsageFormSheet open onOpenChange={() => {}} itemId="glue" objectId="obj-1" />)
    const qty = await screen.findByLabelText(/^Фактично використано/)
    expect(qty).toHaveValue('')
    await screen.findByRole('option', { name: /Новий товар/ })
    // вибрали новий товар (так його вибирає «+ Новий» після збереження) і ввели кількість
    chooseItem('new')
    fireEvent.change(screen.getByLabelText(/^Фактично використано/), { target: { value: '5' } })
    // зміна товару чи об'єкта не змінює введене
    expect(screen.getByLabelText(/^Фактично використано/)).toHaveValue('5')
    await waitFor(() => expect(screen.getByLabelText('Товар')).toHaveValue('new'))
    fireEvent.click(await screen.findByRole('button', { name: 'Додати закупівлю' }))
    const sheet = await screen.findByRole('dialog', { name: 'Закупівля' })
    await waitFor(() => expect(within(sheet).getByLabelText('Товар')).toHaveValue('new'))
    expect(within(sheet).getByLabelText(/^Ціна за/)).toHaveValue('')
    expect(within(sheet).getByText(/Закупівель цього товару ще не було/)).toBeInTheDocument()
  })
})
