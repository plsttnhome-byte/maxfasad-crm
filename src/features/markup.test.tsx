import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ObjectRow, ObjectSummary } from './objects/api'
import { CompleteObjectDialog } from './objects/completion'
import { ObjectMoneyList } from './objects/cost-breakdown'
import { ObjectFormSheet } from './objects/object-form'
import type { Usage } from './stock/api'
import { UsageFormSheet } from './stock/usage-form'

const rpc = vi.fn()

const usage = (
  id: string,
  name: string,
  unit: string,
  qty: number,
  cost: number,
  percent: number | null,
  unitPrice: number | null,
): Usage =>
  ({
    id,
    object_id: 'obj-m',
    item_id: `item-${id}`,
    qty,
    date: '2026-12-10',
    created_at: '2026-12-10T10:00:00Z',
    total_cost: cost,
    markup_percent: percent,
    client_unit_price: unitPrice,
    cancelled_at: null,
    comment: '',
    item: { name, unit: { name: unit } },
  }) as unknown as Usage

// приклад власника: 100 000; пінопласт 12 000 → +30 % = 15 600; клей 40 × 200 = 8 000 → 40 × 260 = 10 400
const DATA: Record<string, unknown[]> = {
  usages: [
    usage('u1', 'Пінопласт', 'м²', 60, 12000, 30, null),
    usage('u2', 'Клей', 'мішок', 40, 8000, null, 260),
  ],
  v_object_summary: [
    {
      id: 'obj-m',
      address: 'М',
      price: 100000,
      total_price: 100000,
      archived_at: null,
      completed_at: null,
    },
  ],
  app_settings: [{ default_markup_percent: 30 }],
  items: [],
}

function table(name: string) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    is: () => chain,
    in: () => chain,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    single: () => Promise.resolve({ data: (DATA[name] ?? [{ id: 'x' }])[0], error: null }),
    then: (resolve: (x: unknown) => void) => resolve({ data: DATA[name] ?? [], error: null }),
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
      return Promise.resolve({ data: null, error: null })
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
})

const object = {
  id: 'obj-m',
  price: 100000,
  completed_at: null,
  archived_at: null,
} as unknown as ObjectRow
const summary = {
  id: 'obj-m',
  materials_total: 20000,
  expenses_total: 30000,
  markup_amount: 6000,
  paid: 40000,
} as unknown as ObjectSummary

describe('вікно завершення: «Для клієнта» як чек і «Мій прибуток»', () => {
  it('100 000 не росте; «Решта — за роботу» 74 000; прибуток 50 000 (не 56 000), з них 6 000 на матеріалах', async () => {
    wrap(
      <CompleteObjectDialog
        open
        onOpenChange={() => {}}
        o={object}
        summary={summary}
        materialsCount={2}
        onAddMaterials={() => {}}
      />,
    )
    const dialog = await screen.findByRole('dialog')
    const client = within(dialog).getByRole('region', { name: 'Для клієнта' })
    // кожен матеріал за ціною для клієнта, як отримано, і заробіток на ньому
    expect(await within(client).findByText(/Пінопласт · 60 м² \+30 %/)).toBeInTheDocument()
    expect(within(client).getByText(/^15\s600 грн$/)).toBeInTheDocument()
    expect(within(client).getByText(/Клей · 40 мішок × 260 грн/)).toBeInTheDocument()
    expect(within(client).getByText(/^10\s400 грн$/)).toBeInTheDocument()
    expect(within(client).getByText(/закупівля 12\s000 грн · заробіток/)).toBeInTheDocument()
    // залишок — розрахунок, а не окремо погоджена ціна робіт
    expect(within(client).getByText('Решта — за роботу')).toBeInTheDocument()
    expect(
      within(client).getByText('загальна сума мінус матеріали для клієнта'),
    ).toBeInTheDocument()
    expect(within(client).getByText(/^74\s000 грн$/)).toBeInTheDocument()
    expect(within(client).getByText('Загальна сума для клієнта')).toBeInTheDocument()
    expect(within(client).getByText(/^100\s000 грн$/)).toBeInTheDocument()
    expect(within(client).getByText(/^60\s000 грн$/)).toBeInTheDocument() // залишилось отримати

    const mine = within(dialog).getByRole('region', { name: 'Мій прибуток' })
    expect(within(mine).getByText('Клієнт платить')).toBeInTheDocument()
    // 50 000 — і собівартість (20 000 + 30 000), і фінальний прибуток (100 000 − 50 000)
    expect(within(mine).getAllByText(/^50\s000 грн$/)).toHaveLength(2)
    expect(within(dialog).queryByText(/^56\s000 грн$/)).not.toBeInTheDocument()
    const split = within(mine).getByTestId('profit-split')
    expect(within(split).getByText('44 000 грн')).toBeInTheDocument() // на роботі
    expect(within(split).getByText('6 000 грн')).toBeInTheDocument() // на матеріалах
    expect(within(split).getByText(/уже входить у прибуток/)).toBeInTheDocument()
    // полів відсотків у вікні немає
    expect(within(dialog).queryByLabelText(/Націнка, %/)).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Завершити' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('complete_object', { p_object_id: 'obj-m' }),
    )
  })
})

describe('«Огляд»: матеріали для клієнта більші за загальну суму', () => {
  it('«Решта — за роботу» від’ємна — попередження', () => {
    wrap(
      <ObjectMoneyList
        objectId="obj-m"
        price={1_000_000}
        materials={1_000_000}
        expenses={0}
        profit={0}
        profitLabel="Очікуваний прибуток"
        showProfit={false}
        earnings={{
          amount: 300_000,
          materialsPrice: 1_300_000,
          materialsBase: 1_000_000,
          workShare: -300_000,
        }}
      />,
    )
    expect(screen.getByText(/Матеріали для клієнта більші за загальну суму/)).toBeInTheDocument()
  })
})

describe('форма «Використано на об’єкті»', () => {
  it('на будь-якому об’єкті: перемикач «Відсоток | Ціна» з типовими 30 %', async () => {
    wrap(<UsageFormSheet open onOpenChange={() => {}} objectId="obj-m" />)
    const percent = await screen.findByLabelText('Націнка, %')
    await waitFor(() => expect(percent).toHaveValue('30'))
    fireEvent.click(screen.getByRole('radio', { name: 'Ціна за одиницю' }))
    const price = screen.getByLabelText('Ціна для клієнта за одиницю, грн')
    expect(price).toHaveValue('')
    fireEvent.change(price, { target: { value: '12,345' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Ціна у форматі 400 або 400,50')
  })
})

describe('форма об’єкта', () => {
  it('поле «Загальна сума для клієнта» з підказкою; відсотка в об’єкті немає', async () => {
    wrap(<ObjectFormSheet open onOpenChange={() => {}} />)
    expect(await screen.findByLabelText('Загальна сума для клієнта, грн')).toBeInTheDocument()
    expect(
      screen.getByText(/Повна погоджена сума за об’єкт: робота й матеріали разом/),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/Націнка/)).not.toBeInTheDocument()
  })
})
