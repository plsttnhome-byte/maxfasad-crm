import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Sale } from './sales/api'
import { SaleFormSheet } from './sales/sale-form'

const rpc = vi.fn()
let rpcResults: { data: unknown; error: unknown }[] = []
/** Точний перегляд бази (`preview_stock_change`) — окремо від збережень. */
const previews = vi.fn()
let preview: (args: Record<string, unknown>) => unknown = () => ({ changes: [] })

const ITEMS = [
  {
    id: 'item-glue',
    name: 'Клей',
    unit: { name: 'відро' },
    stock_qty: 12,
    stock_value: 6600,
    avg_cost: 550,
    default_sale_price: 750,
    archived_at: null,
  },
  {
    id: 'item-mesh',
    name: 'Сітка',
    unit: { name: 'м²' },
    stock_qty: 100,
    stock_value: 7200,
    avg_cost: 72,
    default_sale_price: null,
    archived_at: null,
  },
]
const DATA: Record<string, unknown[]> = {
  items: ITEMS,
  clients: [{ id: 'client-1', name: 'Петро', archived_at: null }],
  sale_items: [{ item_id: 'item-mesh', list_price: 95, seq: 10 }],
}

function table(name: string) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    is: () => chain,
    in: () => chain,
    limit: () => chain,
    then: (resolve: (x: unknown) => void) => resolve({ data: DATA[name] ?? [], error: null }),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({
    from: (name: string) => table(name),
    rpc: (fn: string, args: { p_args?: Record<string, unknown> }) => {
      if (fn === 'preview_stock_change') {
        previews(args)
        return Promise.resolve({ data: preview(args.p_args ?? {}), error: null })
      }
      rpc(fn, args)
      return Promise.resolve(rpcResults.shift() ?? { data: null, error: null })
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
  previews.mockReset()
  rpcResults = []
  preview = () => ({ changes: [] })
})

const pick = async (index: number, itemId: string) => {
  const select = await screen.findByLabelText(`Товар ${index}`)
  await screen.findAllByRole('option', { name: /Клей/ })
  fireEvent.change(select, { target: { value: itemId } })
}

describe('форма продажу', () => {
  it('ціна з картки, «Фактично отримано» = прайс, знижка — меншою сумою', async () => {
    wrap(<SaleFormSheet open onOpenChange={() => {}} />)
    await pick(1, 'item-glue')
    await waitFor(() => expect(screen.getByLabelText('Ціна, грн')).toHaveValue('750'))
    fireEvent.change(screen.getByLabelText('Кількість, відро'), { target: { value: '5' } })
    const received = screen.getByLabelText('Фактично отримано')
    await waitFor(() => expect(received).toHaveValue('3 750'))
    // точна собівартість від бази: 5 × 550 із закупівлі 01.12 → прибуток 1 000, маржа 26,7 %
    preview = () => ({
      changes: [],
      self: {
        total: 2750,
        items: [
          {
            item_id: 'item-glue',
            qty: 5,
            cost: 2750,
            revenue: 0,
            lines: [
              {
                qty: 5,
                value: 2750,
                layer: {
                  id: 'l1',
                  date: '2026-12-01',
                  seq: 1,
                  purchase: { date: '2026-12-01', qty: 12, unit_cost: 550 },
                },
              },
            ],
          },
        ],
      },
    })
    expect(await screen.findByText(/маржа 26,7 %/)).toBeInTheDocument()
    const line = screen.getByRole('group', { name: 'Собівартість: товар 1' })
    expect(line).toHaveTextContent(/5\s+відро × 550\s+грн = 2\s750\s+грн/)
    expect(line).toHaveTextContent('закупівля від 01.12.2026')
    expect(document.body).not.toHaveTextContent(/приблизно/i)
    expect(previews.mock.calls.at(-1)?.[0]).toMatchObject({
      p_fn: 'save_sale',
      p_args: { p_is_new: true, p_lines: [{ item_id: 'item-glue', qty: '5', list_price: '750' }] },
    })

    fireEvent.change(received, { target: { value: '3600' } })
    expect(await screen.findByText(/Знижка 150 грн \(4,0 %\)/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    const [fn, args] = rpc.mock.calls[0] as [string, Record<string, unknown>]
    expect(fn).toBe('save_sale')
    expect(args).toMatchObject({
      p_is_new: true,
      p_client_id: null,
      p_buyer_name: '',
      p_amount_received: '3600.00',
      p_lines: [{ item_id: 'item-glue', qty: '5', list_price: '750' }],
    })
    expect(args.p_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('ціна з останнього продажу, якщо в картці її немає; отримано більше за прайс', async () => {
    wrap(<SaleFormSheet open onOpenChange={() => {}} />)
    await pick(1, 'item-mesh')
    await waitFor(() => expect(screen.getByLabelText('Ціна, грн')).toHaveValue('95'))
    fireEvent.change(screen.getByLabelText('Кількість, м²'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Фактично отримано'), { target: { value: '290' } })
    expect(await screen.findByText(/Отримано на 100 грн більше за прайс/)).toBeInTheDocument()
  })

  it('нестача: «Є 12, вказано 15», зберегти не можна; «Продати 12» виправляє', async () => {
    wrap(<SaleFormSheet open onOpenChange={() => {}} />)
    await pick(1, 'item-glue')
    const qty = screen.getByLabelText('Кількість, відро')
    fireEvent.change(qty, { target: { value: '15' } })
    expect(await screen.findByText(/Є 12, вказано 15/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    expect(await screen.findByText(/Не вистачає товару на складі/)).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Продати 12' }))
    await waitFor(() => expect(qty).toHaveValue('12'))
    expect(screen.queryByText(/Є 12, вказано/)).not.toBeInTheDocument()
  })

  it('кілька товарів; товар не повторюється в іншому рядку', async () => {
    wrap(<SaleFormSheet open onOpenChange={() => {}} />)
    await pick(1, 'item-glue')
    fireEvent.click(screen.getByRole('button', { name: 'Додати товар' }))
    const second = await screen.findByLabelText('Товар 2')
    const options = Array.from((second as HTMLSelectElement).options).map((o) => o.value)
    expect(options).not.toContain('item-glue')
    fireEvent.change(second, { target: { value: 'item-mesh' } })
    fireEvent.change(screen.getByLabelText('Кількість, відро'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Кількість, м²'), { target: { value: '1' } })
    fireEvent.change(screen.getAllByLabelText('Ціна, грн')[1]!, { target: { value: '800' } })
    await waitFor(() => expect(screen.getByLabelText('Фактично отримано')).toHaveValue('4 550'))
    fireEvent.change(screen.getByLabelText('Фактично отримано'), { target: { value: '4 400' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toHaveProperty('p_lines', [
      { item_id: 'item-glue', qty: '5', list_price: '750' },
      { item_id: 'item-mesh', qty: '1', list_price: '800' },
    ])
  })

  it("покупець — взаємовиключно: клієнт АБО ім'я АБО роздріб", async () => {
    wrap(<SaleFormSheet open onOpenChange={() => {}} />)
    await pick(1, 'item-glue')
    fireEvent.change(screen.getByLabelText('Кількість, відро'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: "Ім'я" }))
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    expect(await screen.findByText("Вкажіть ім'я покупця")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Ім'я покупця"), { target: { value: ' Сусід ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Клієнт' }))
    fireEvent.change(screen.getByLabelText('Клієнт'), { target: { value: 'client-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_client_id: 'client-1', p_buyer_name: '' })
  })

  it('повторне збереження після помилки — з тим самим id (без дубля)', async () => {
    rpcResults = [
      { data: null, error: { message: 'Немає з’єднання' } },
      { data: 'ok', error: null },
    ]
    wrap(<SaleFormSheet open onOpenChange={() => {}} />)
    await pick(1, 'item-glue')
    fireEvent.change(screen.getByLabelText('Кількість, відро'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти продаж' }))
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2))
    const first = rpc.mock.calls[0]?.[1] as Record<string, unknown>
    const second = rpc.mock.calls[1]?.[1] as Record<string, unknown>
    expect(second.p_id).toBe(first.p_id)
    expect(second.p_is_new).toBe(true)
  })

  it('зміна продажу: p_is_new = false, рядки в тому ж порядку, отримане збережено', async () => {
    const sale = {
      id: 'sale-1',
      date: '2026-11-04',
      client_id: null,
      buyer_name: 'Іван',
      amount_received: 4400,
      list_total: 4550,
      comment: '',
      cancelled_at: null,
      client: null,
      lines: [
        { id: 'l1', item_id: 'item-glue', qty: 5, list_price: 750, seq: 1, cancelled_at: null },
        { id: 'l2', item_id: 'item-mesh', qty: 1, list_price: 800, seq: 2, cancelled_at: null },
        {
          id: 'l0',
          item_id: 'item-mesh',
          qty: 9,
          list_price: 1,
          seq: 0,
          cancelled_at: '2026-11-04',
        },
      ],
    } as unknown as Sale
    wrap(<SaleFormSheet open onOpenChange={() => {}} sale={sale} />)
    await waitFor(() => expect(screen.getByLabelText('Фактично отримано')).toHaveValue('4 400'))
    expect(screen.getByLabelText("Ім'я покупця")).toHaveValue('Іван')
    // доступно = залишок + кількість цього продажу: 12 + 5 = 17
    expect(await screen.findByText(/На складі: 17 відро/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_id: 'sale-1',
      p_is_new: false,
      p_buyer_name: 'Іван',
      p_amount_received: '4400.00',
      p_lines: [
        { item_id: 'item-glue', qty: '5', list_price: '750' },
        { item_id: 'item-mesh', qty: '1', list_price: '800' },
      ],
    })
  })
})
