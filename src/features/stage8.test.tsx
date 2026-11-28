import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FinancePage } from './finance/finance-page'
import { HomePage } from './home/home-page'

/** Рядок v_operations (гривні, як у базі). */
let n = 0
function row(kind: string, date: string, over: Record<string, unknown> = {}) {
  n += 1
  return {
    kind,
    id: `op-${n}`,
    date,
    happened_at: `${date}T10:00:00.${String(n).padStart(6, '0')}+00:00`,
    cancelled_at: null,
    cancel_reason: '',
    object_id: null,
    object_address: null,
    party_name: null,
    category_id: null,
    category_name: null,
    category_key: null,
    item_id: null,
    item_name: null,
    qty: null,
    title: '',
    comment: '',
    money_in: 0,
    money_out: 0,
    stock_in: 0,
    stock_out_objects: 0,
    stock_out_sales: 0,
    profit: 0,
    revenue: 0,
    source_table: null,
    source_id: null,
    old_value: null,
    new_value: null,
    ...over,
  }
}
const C = { object_id: 'C', object_address: 'вул. Сонячна 5' }
const plaster = { item_id: 'pl', item_name: 'Штукатурка' }

/** Сценарій Н після всіх змін (жовтень — листопад 2026). */
const OPS = [
  row('purchase', '2026-10-01', { ...plaster, qty: 3, money_out: 1650, stock_in: 1650 }),
  row('payment', '2026-10-05', { ...C, party_name: 'Петро', money_in: 70000 }),
  row('expense', '2026-10-10', {
    ...C,
    category_id: 'rent',
    category_name: 'Оренда',
    category_key: 'rent',
    money_out: 800,
  }),
  row('expense', '2026-10-10', {
    ...C,
    category_id: 'rent',
    category_name: 'Оренда',
    category_key: 'rent',
    money_out: 800,
    cancelled_at: '2026-11-05T09:00:00Z',
    cancel_reason: 'дубль',
  }),
  row('expense', '2026-10-12', {
    ...C,
    category_id: 'tr',
    category_name: 'Транспорт / паливо',
    category_key: 'tr',
    money_out: 1200,
  }),
  row('usage', '2026-10-12', { ...C, ...plaster, qty: 2, stock_out_objects: 1100 }),
  row('completion', '2026-10-15', { ...C, party_name: 'Петро', profit: 95250, revenue: 100000 }),
  row('payment', '2026-11-03', { ...C, party_name: 'Петро', money_in: 30000 }),
  row('correction', '2026-11-05', {
    ...C,
    category_name: 'Транспорт / паливо',
    profit: 300,
    old_value: 1500,
    new_value: 1200,
    source_table: 'expenses',
  }),
  row('correction', '2026-11-05', {
    ...C,
    category_name: 'Оренда',
    profit: 800,
    old_value: 800,
    new_value: null,
    source_table: 'expenses',
  }),
  row('correction', '2026-11-06', {
    ...C,
    ...plaster,
    title: 'recost',
    profit: 550,
    old_value: 1650,
    new_value: 1100,
    source_table: 'usages',
  }),
  row('purchase', '2026-11-10', { ...plaster, qty: 20, money_out: 11000, stock_in: 11000 }),
  row('sale', '2026-11-12', {
    item_name: 'Штукатурка × 5',
    money_in: 3750,
    stock_out_sales: 2750,
    profit: 1000,
    revenue: 3750,
  }),
  row('usage', '2026-11-14', {
    object_id: 'D',
    object_address: 'Д',
    ...plaster,
    qty: 3,
    stock_out_objects: 1650,
  }),
  row('expense', '2026-11-20', {
    category_id: 'ads',
    category_name: 'Реклама',
    category_key: 'ads',
    money_out: 2000,
    profit: -2000,
  }),
]

const DATA: Record<string, unknown> = {
  v_operations: OPS,
  items: [
    {
      id: 'pl',
      name: 'Штукатурка',
      group_name: '',
      unit: { name: 'мішок' },
      stock_qty: 13,
      stock_value: 7150,
      min_stock: 20,
      archived_at: null,
    },
  ],
  v_object_summary: [
    {
      id: 'C',
      address: 'вул. Сонячна 5',
      client_name: 'Петро',
      price: 100000,
      paid: 90000,
      left_to_pay: 10000,
      expected_profit: null,
      archived_at: null,
      completed_at: '2026-10-15T10:00:00Z',
    },
    {
      id: 'A',
      address: 'вул. Нова 1',
      client_name: 'Ірина',
      status_name: 'В роботі',
      price: 50000,
      paid: 20000,
      left_to_pay: 30000,
      expected_profit: 41000,
      archived_at: null,
      completed_at: null,
    },
  ],
  objects: [
    {
      id: 'A',
      address: 'вул. Нова 1',
      estimate_approved_at: '2026-11-01T10:00:00+00:00',
      estimate_changed_at: '2026-11-02T10:00:00+00:00',
    },
  ],
  clients: [],
  expense_categories: [],
}

function table(name: string) {
  const chain: Record<string, unknown> = {}
  for (const m of [
    'select',
    'order',
    'eq',
    'gte',
    'lte',
    'in',
    'is',
    'not',
    'limit',
    'single',
    'range',
  ]) {
    chain[m] = () => chain
  }
  chain.then = (resolve: (x: unknown) => void) => {
    const data = DATA[name] ?? []
    resolve({ data, error: null, count: Array.isArray(data) ? data.length : null })
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name) }),
}))

let blobs: Blob[] = []
beforeEach(() => {
  blobs = []
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
  URL.createObjectURL = vi.fn((b: Blob) => {
    blobs.push(b)
    return 'blob:test'
  }) as typeof URL.createObjectURL
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.useRealTimers())

function wrap(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance" element={<FinancePage />} />
          <Route element={<OutletWithContext />}>
            <Route path="/" element={<HomePage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function OutletWithContext() {
  return <Outlet context={{ openQuickAction: () => {} }} />
}

const money = (s: string) => new RegExp(`^${s.replace(/ /g, '\\s')} грн$`)

describe('Фінанси → Огляд (сценарій Н, листопад)', () => {
  it('підсумок, маржинальність із поясненням, примітка про пізніші зміни', async () => {
    wrap('/finance?m=2026-11')
    const kpis = await screen.findByRole('region', { name: 'Підсумок' })
    expect(within(kpis).getByText(money('650'))).toBeInTheDocument()
    expect(within(kpis).getByText(money('33 750'))).toBeInTheDocument()
    expect(within(kpis).getByText(money('13 000'))).toBeInTheDocument()
    expect(within(kpis).getByText('17,3 %')).toBeInTheDocument()
    expect(screen.getAllByText(/враховують пізніші зміни й скасування/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Маржинальність бізнесу = прибуток бізнесу ÷/)).toBeInTheDocument()
    // склад: 550 + 11 000 − 1 650 − 2 750 = 7 150
    expect(screen.getAllByText(money('7 150')).length).toBeGreaterThan(0)
  })

  it('натискання на категорію відкриває панель: сума в шапці = сумі рядків', async () => {
    wrap('/finance?m=2026-11')
    fireEvent.click(await screen.findByRole('button', { name: /Реклама/ }))
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText('Разом · 1 рядк.')).toBeInTheDocument()
    expect(within(panel).getAllByText(money('2 000')).length).toBeGreaterThanOrEqual(2)
    expect(within(panel).getByText(/20\.11\.2026 · загальна, без об'єкта/)).toBeInTheDocument()
  })

  it('прибуток бізнесу: усі рядки з прибутком, разом +650', async () => {
    wrap('/finance?m=2026-11')
    fireEvent.click(await screen.findByRole('button', { name: /^= Прибуток бізнесу/ }))
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText('Разом · 5 рядк.')).toBeInTheDocument()
    expect(within(panel).getByText(money('\\+650'))).toBeInTheDocument()
  })

  it('звіт у CSV: BOM, «;», підсумки', async () => {
    wrap('/finance?m=2026-11')
    fireEvent.click(await screen.findByRole('button', { name: /Звіт у CSV/ }))
    expect(blobs).toHaveLength(1)
    const text = await blobs[0]!.text()
    // BOM: Blob.text() його відкидає, тому перевіряємо перші байти
    expect([...new Uint8Array(await blobs[0]!.arrayBuffer()).slice(0, 3)]).toEqual([
      0xef, 0xbb, 0xbf,
    ])
    expect(text).toContain('Прибуток бізнесу;650,00;95250,00')
    expect(text).toContain('Надійшло грошей;33750,00;70000,00')
    expect(text).toContain('На кінець;7150,00')
  })
})

describe('Фінанси → Операції', () => {
  it('фільтри, «без руху грошей», скасовані, CSV поточного списку', async () => {
    wrap('/finance?tab=operations&m=2026-10')
    expect(await screen.findByText('Операцій: 6')).toBeInTheDocument()
    // реальна одиниця товару замість «од.»: закупівля й використання
    expect(await screen.findByText(/01.10.2026 · 3 мішок/)).toBeInTheDocument()
    expect(screen.getByText(/12.10.2026 · 2 мішок → вул. Сонячна 5/)).toBeInTheDocument()
    expect(screen.queryByText(/ од./)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Напрям'), { target: { value: 'none' } })
    expect(await screen.findByText('Операцій: 2')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Напрям'), { target: { value: 'all' } })
    fireEvent.click(screen.getByRole('button', { name: /Показати скасовані \(1\)/ }))
    expect(await screen.findByText('Операцій: 7')).toBeInTheDocument()
    expect(screen.getByText('Скасовано')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Пошук операцій'), { target: { value: 'оренда' } })
    expect(await screen.findByText('Операцій: 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
    const text = await blobs[0]!.text()
    expect(text.split('\r\n').filter(Boolean)).toHaveLength(3) // заголовок + 2 рядки
    expect(text).toContain(';так;дубль')
  })
})

describe('Головна', () => {
  it('цей місяць, активні об’єкти, нагадування, останні операції', async () => {
    wrap('/')
    expect(await screen.findByText('Цей місяць')).toBeInTheDocument()
    expect((await screen.findAllByText('вул. Нова 1')).length).toBe(2) // активні + нагадування
    expect(screen.getByText("Об'єкт завершено, залишилось отримати")).toBeInTheDocument()
    expect(
      await screen.findByText('Кошторис змінено після погодження з клієнтом'),
    ).toBeInTheDocument()
    expect(screen.getByText('Закінчуються товари: 1')).toBeInTheDocument()
    expect(screen.getByText('Останні операції')).toBeInTheDocument()
  })

  it('пошук по об’єктах і товарах', async () => {
    wrap('/')
    fireEvent.change(await screen.findByLabelText('Пошук'), { target: { value: 'штук' } })
    expect(await screen.findByText('Штукатурка')).toBeInTheDocument()
    expect(screen.queryByText('Цей місяць')).not.toBeInTheDocument()
  })
})
