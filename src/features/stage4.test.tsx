import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  estimateCostKopecks,
  isLowStock,
  lineTotalKopecks,
  priceDiffersMuch,
  shortageQty,
} from '@/lib/calc/stock'
import { formatPrice, formatQty, parseDecimal } from '@/lib/format'
import { PurchaseFormSheet } from './stock/purchase-form'
import { UsageFormSheet } from './stock/usage-form'

const rpc = vi.fn()
let usagesData: unknown[] = []

const ITEMS = [
  {
    id: 'item-1',
    name: 'Клей 25 кг',
    unit_id: 'u1',
    unit: { name: 'відро' },
    group_name: '',
    stock_qty: 12,
    stock_value: 6600,
    avg_cost: 550,
    last_purchase_price: 550,
    min_stock: null,
    archived_at: null,
  },
]
const OBJECTS = [
  {
    id: 'obj-1',
    address: 'вул. Шевченка 12',
    client_name: 'Петро',
    price: 100000,
    cost_total: 0,
    materials_total: 0,
    expenses_total: 0,
    archived_at: null,
    completed_at: null,
  },
]

function table(name: string) {
  const data =
    name === 'items'
      ? ITEMS
      : name === 'v_object_summary'
        ? OBJECTS
        : name === 'usages'
          ? usagesData
          : []
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    limit: () => chain,
    then: (resolve: (x: unknown) => void) => resolve({ data, error: null }),
  }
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
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  rpc.mockReset()
  usagesData = []
})

describe('числа складу', () => {
  it('розбирає кількість і ціну з потрібною точністю', () => {
    expect(parseDecimal('12,5', 3)).toBe('12.5')
    expect(parseDecimal(' 1 200.125 ', 3)).toBe('1200.125')
    expect(parseDecimal('0,10', 3)).toBe('0.1')
    expect(parseDecimal('007', 3)).toBe('7')
    expect(parseDecimal('1,2345', 3)).toBeNull()
    expect(parseDecimal('13,3334', 4)).toBe('13.3334')
    expect(parseDecimal('-1', 3)).toBeNull()
    expect(parseDecimal('abc', 3)).toBeNull()
    expect(parseDecimal('', 3)).toBeNull()
  })

  it('показує кількість і ціну по-українськи', () => {
    expect(formatQty(2.375)).toBe('2,375')
    expect(formatQty(12)).toBe('12')
    expect(formatPrice(13.334)).toMatch(/^13,334\sгрн$/)
  })

  it('сума закупівлі = round(кількість × ціна, 2), як у базі', () => {
    expect(lineTotalKopecks('20', '550')).toBe(1_100_000)
    expect(lineTotalKopecks('3', '33.3333')).toBe(10_000)
    expect(lineTotalKopecks('2.5', '99.99')).toBe(24_998) // 249,975 → 249,98
    expect(lineTotalKopecks('0.001', '0.0001')).toBe(0)
    expect(estimateCostKopecks('3', 550)).toBe(165_000)
    expect(estimateCostKopecks('3', null)).toBe(0)
  })

  it('ціна, що відрізняється більше ніж на 30 %, і нестача', () => {
    expect(priceDiffersMuch('750', 550)).toBe(true)
    expect(priceDiffersMuch('500', 550)).toBe(false)
    expect(priceDiffersMuch('715', 550)).toBe(false) // рівно 30 %
    expect(priceDiffersMuch('100', null)).toBe(false)
    expect(shortageQty('15', 12)).toBe(3)
    expect(shortageQty('12', 12)).toBe(0)
    expect(shortageQty('0.5', 0.25)).toBe(0.25)
    expect(isLowStock({ stock_qty: 2, min_stock: 5 })).toBe(true)
    expect(isLowStock({ stock_qty: 5, min_stock: 5 })).toBe(false)
    expect(isLowStock({ stock_qty: 0, min_stock: null })).toBe(false)
  })
})

describe('форма закупівлі', () => {
  it('бере ціну з минулої закупівлі, рахує суму й передає рядки в save_purchase', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} />)
    const select = await screen.findByLabelText('Товар')
    await screen.findByRole('option', { name: /Клей 25 кг/ })
    fireEvent.change(select, { target: { value: 'item-1' } })
    await waitFor(() => expect(screen.getByLabelText('Ціна за відро')).toHaveValue('550'))

    fireEvent.change(screen.getByLabelText('Кількість, відро'), { target: { value: '2,5' } })
    expect(await screen.findByText(/1\s375\sгрн/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Ціна за відро'), { target: { value: '800' } })
    expect(await screen.findByText(/більше ніж на 30 %/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Зберегти закупівлю' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[0]).toBe('save_purchase')
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_id: null,
      p_item_id: 'item-1',
      p_qty: '2.5',
      p_unit_cost: '800',
    })
  })

  it('з картки товару (товар уже вибраний) теж підставляє минулу ціну', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} itemId="item-1" />)
    await waitFor(() => expect(screen.getByLabelText('Ціна за відро')).toHaveValue('550'))
  })

  it('не зберігає без товару й з неправильною кількістю', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Зберегти закупівлю' }))
    expect(await screen.findByText('Виберіть товар')).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe("форма «Використано на об'єкті»", () => {
  it('«Є 12, вказано 15» → «Записати 12» → save_usage з 12', async () => {
    wrap(<UsageFormSheet open onOpenChange={() => {}} objectId="obj-1" itemId="item-1" />)
    const qty = await screen.findByLabelText('Фактично використано, відро')
    fireEvent.change(qty, { target: { value: '15' } })
    expect(await screen.findByText(/Є 12, вказано 15/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Додати закупівлю' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Записати 12' }))
    await waitFor(() => expect(qty).toHaveValue('12'))
    expect(screen.queryByText(/Є 12, вказано/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]).toEqual([
      'save_usage',
      expect.objectContaining({
        p_id: null,
        p_object_id: 'obj-1',
        p_item_id: 'item-1',
        p_qty: '12',
      }),
    ])
  })

  it("товар уже записано на об'єкт — змінює наявний запис, а не створює новий", async () => {
    usagesData = [
      {
        id: 'usage-1',
        object_id: 'obj-1',
        item_id: 'item-1',
        qty: 3,
        total_cost: 1650,
        date: '2026-11-03',
        cancelled_at: null,
        item: { name: 'Клей 25 кг', unit: { name: 'відро' } },
      },
    ]
    wrap(<UsageFormSheet open onOpenChange={() => {}} objectId="obj-1" itemId="item-1" />)
    expect(await screen.findByText(/уже записано на об'єкт: 3 відро/)).toBeInTheDocument()
    const qty = screen.getByLabelText('Фактично використано, відро')
    await waitFor(() => expect(qty).toHaveValue('3'))
    // доступно 12 на складі + 3 цього запису = 15
    fireEvent.change(qty, { target: { value: '15' } })
    expect(screen.queryByText(/Є 15, вказано/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_id: 'usage-1',
      p_qty: '15',
      p_date: '2026-11-03',
    })
  })
})
