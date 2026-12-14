import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isLowStock, lineTotalKopecks, priceDiffersMuch, shortageQty } from '@/lib/calc/stock'
import { formatPrice, formatQty, parseDecimal } from '@/lib/format'
import { PurchaseFormSheet } from './stock/purchase-form'
import type { StockRow } from './stock/api'
import { UsageFormSheet } from './stock/usage-form'

const rpc = vi.fn()
let usagesData: unknown[] = []
/** Точний перегляд бази (`preview_stock_change`) — окремо від збережень. */
const previews = vi.fn()
let preview: (args: Record<string, unknown>) => unknown = () => ({ changes: [] })
/** Відповідь збереження (за замовчуванням — успіх). */
let saveResult: { data: unknown; error: unknown } = { data: 'new-id', error: null }

/** Партія закупівлі для відповіді перегляду. */
const batch = (qty: number, value: number, date: string, unitCost: number, seq = 1) => ({
  qty,
  value,
  layer: { id: `l${seq}`, date, seq, purchase: { date, qty: 10, unit_cost: unitCost } },
})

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
    total_price: 100000,
    cost_total: 0,
    materials_total: 0,
    expenses_total: 0,
    archived_at: null,
    completed_at: null,
  },
  {
    id: 'obj-done',
    address: 'вул. Мирна 2',
    client_name: 'Петро',
    price: 60000,
    total_price: 60000,
    cost_total: 0,
    materials_total: 300,
    expenses_total: 0,
    archived_at: null,
    completed_at: '2026-12-05T10:00:00Z',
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
    rpc: (fn: string, args: { p_args?: Record<string, unknown> }) => {
      if (fn === 'preview_stock_change') {
        previews(args)
        return Promise.resolve({ data: preview(args.p_args ?? {}), error: null })
      }
      rpc(fn, args)
      return Promise.resolve(saveResult)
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
  preview = () => ({ changes: [] })
  saveResult = { data: 'new-id', error: null }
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
    // точна ціна в розрахунках — як збережено (до 4 знаків)
    expect(formatPrice(13.334)).toMatch(/^13,334\sгрн$/)
  })

  it('сума закупівлі = round(кількість × ціна, 2), як у базі', () => {
    expect(lineTotalKopecks('20', '550')).toBe(1_100_000)
    expect(lineTotalKopecks('3', '33.3333')).toBe(10_000)
    expect(lineTotalKopecks('2.5', '99.99')).toBe(24_998) // 249,975 → 249,98
    expect(lineTotalKopecks('0.001', '0.0001')).toBe(0)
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
    expect(isLowStock({ stock_qty: 5, min_stock: 5 })).toBe(true) // рівно на мінімумі — поповнити
    expect(isLowStock({ stock_qty: 6, min_stock: 5 })).toBe(false)
    expect(isLowStock({ stock_qty: 0, min_stock: null })).toBe(false)
  })
})

describe('форма закупівлі', () => {
  it('помилка збереження — над кнопками (без прокрутки), з підказкою, що робити', async () => {
    saveResult = {
      data: null,
      error: {
        code: '23514',
        message: 'Не вистачає товару «Клей 25 кг»: на 12.11.2026 було б 5 відро, а списується 10',
      },
    }
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} itemId="item-1" />)
    await waitFor(() => expect(screen.getByLabelText('Ціна за відро')).toHaveValue('550'))
    fireEvent.change(screen.getByLabelText('Кількість, відро'), { target: { value: '5' } })
    const save = screen.getByRole('button', { name: 'Зберегти закупівлю' })
    fireEvent.click(save)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Не вистачає товару «Клей 25 кг»: на 12.11.2026 було б 5 відро, а списується 10. Залиште більшу кількість чи ранішу дату або спершу змініть записи, що списують товар на цю дату.',
    )
    // у тому самому закріпленому блоці, що й кнопки, і перед ними; лише одне повідомлення
    expect(alert.parentElement).toContainElement(save)
    expect(alert.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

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

describe("форма «Використано на об'єкті»: точна собівартість FIFO", () => {
  it("дві партії: 7 × 100 + 5 × 120 = 1 300 — сума, джерела й прибуток об'єкта; зміна кількості — нова сума", async () => {
    preview = (a) =>
      a.p_qty === '12'
        ? {
            changes: [],
            self: {
              total: 1300,
              qty: 12,
              lines: [batch(7, 700, '2026-12-01', 100, 1), batch(5, 600, '2026-12-02', 120, 2)],
            },
          }
        : a.p_qty === '2.5'
          ? {
              changes: [],
              self: { total: 250, qty: 2.5, lines: [batch(2.5, 250, '2026-12-01', 100)] },
            }
          : { changes: [] }
    wrap(<UsageFormSheet open onOpenChange={() => {}} objectId="obj-1" itemId="item-1" />)
    const qty = await screen.findByLabelText('Фактично використано, відро')
    fireEvent.change(qty, { target: { value: '12' } })
    const cost = await screen.findByRole('region', { name: 'Собівартість' })
    expect(cost).toHaveTextContent('Рахуємо собівартість…')
    await waitFor(() => expect(cost).toHaveTextContent(/1\s300\sгрн/))
    const lines = within(cost).getAllByRole('listitem')
    expect(lines[0]).toHaveTextContent(/7\sвідро × 100\sгрн = 700\sгрн/)
    expect(lines[0]).toHaveTextContent('закупівля від 01.12.2026')
    expect(lines[1]).toHaveTextContent(/5\sвідро × 120\sгрн = 600\sгрн/)
    expect(lines[1]).toHaveTextContent('закупівля від 02.12.2026')
    // прибуток об'єкта — з точною сумою: 100 000 − 1 300 = 98 700; без «приблизно»
    expect(await screen.findByText("Прибуток об'єкта після збереження")).toBeInTheDocument()
    expect(document.body).toHaveTextContent(/98\s700\sгрн/)
    expect(document.body).not.toHaveTextContent(/приблизно|6\s600|550\sгрн/i)
    expect(previews.mock.calls.at(-1)?.[0]).toMatchObject({
      p_fn: 'save_usage',
      p_args: { p_object_id: 'obj-1', p_item_id: 'item-1', p_qty: '12' },
    })

    // дробова кількість — нова точна сума
    fireEvent.change(qty, { target: { value: '2,5' } })
    await waitFor(() => expect(cost).toHaveTextContent(/250\sгрн/))
    expect(cost).toHaveTextContent(/2,5\sвідро × 100\sгрн = 250\sгрн/)
  })

  it("завершений об'єкт: перегляд — з коментарем і датою самого запису; виправлення = стара − нова", async () => {
    preview = (a) =>
      a.p_qty === '4'
        ? { changes: [], self: { total: 400, qty: 4, lines: [batch(4, 400, '2026-12-01', 100)] } }
        : { changes: [] }
    const usage = {
      id: 'u-done',
      kind: 'usage',
      object_id: 'obj-done',
      object_address: 'вул. Мирна 2',
      item_id: 'item-1',
      item_name: 'Клей 25 кг',
      qty: 3,
      amount: 300,
      date: '2026-12-02',
      comment: 'перший шар',
      cancelled_at: null,
    } as unknown as StockRow
    wrap(<UsageFormSheet open onOpenChange={() => {}} usage={usage} />)
    const qty = await screen.findByLabelText('Фактично використано, відро')
    fireEvent.change(qty, { target: { value: '4' } })
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Собівартість' })).toHaveTextContent(/400\sгрн/),
    )
    expect(previews.mock.calls.at(-1)?.[0]).toMatchObject({
      p_fn: 'save_usage',
      p_args: {
        p_id: 'u-done',
        p_object_id: 'obj-done',
        p_date: '2026-12-02',
        p_qty: '4',
        p_comment: 'перший шар',
      },
    })
    // 300 → 400: виправлення −100 у поточному місяці
    const row = screen.getByText('Виправлення поточного місяця').parentElement!
    expect(row).toHaveTextContent(/−100\sгрн/)
  })

  it('база не може порахувати (нестача на дату) — пояснення замість суми; зберегти можна', async () => {
    preview = () => ({
      changes: [],
      error: 'Не вистачає товару «Клей 25 кг»: на 01.12.2026 було б 0 відро, а списується 3',
    })
    wrap(<UsageFormSheet open onOpenChange={() => {}} objectId="obj-1" itemId="item-1" />)
    fireEvent.change(await screen.findByLabelText('Фактично використано, відро'), {
      target: { value: '3' },
    })
    const cost = await screen.findByRole('region', { name: 'Собівартість' })
    expect(await within(cost).findByRole('alert')).toHaveTextContent(
      'Не вистачає товару «Клей 25 кг»',
    )
    expect(cost).not.toHaveTextContent(/грн$/)
    expect(screen.queryByText(/Прибуток об'єкта після збереження/)).not.toBeInTheDocument()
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

  it("товар уже записано на об'єкт — нове збереження створює ОКРЕМИЙ запис", async () => {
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
    // лише довідка, без «змінить запис» і без підставляння кількості
    expect(
      await screen.findByText(/На цьому об'єкті вже записано 3 відро \(1 запис\)/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/нового не буде/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Підставити/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: "Використано на об'єкті" })).toBeInTheDocument()
    const qty = screen.getByLabelText('Фактично використано, відро')
    expect(qty).toHaveValue('')
    // доступно лише те, що на складі (12): попередній запис не «повертається»
    fireEvent.change(qty, { target: { value: '13' } })
    expect(screen.getByText(/Є 12, вказано 13/)).toBeInTheDocument()
    fireEvent.change(qty, { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_id: null, p_qty: '1.5', p_item_id: 'item-1' })
  })

  it('подвійне швидке натискання «Зберегти» — один запис', async () => {
    wrap(<UsageFormSheet open onOpenChange={() => {}} objectId="obj-1" itemId="item-1" />)
    const qty = await screen.findByLabelText('Фактично використано, відро')
    fireEvent.change(qty, { target: { value: '2' } })
    const button = screen.getByRole('button', { name: 'Зберегти' })
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.submit(qty.closest('form')!)
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})
