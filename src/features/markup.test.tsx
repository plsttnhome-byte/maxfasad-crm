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

describe('вікно завершення: фіксується погоджена сума, заробіток — частина прибутку', () => {
  it('100 000 не росте; прибуток 50 000 (не 56 000); заробіток 6 000 розгортається', async () => {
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
    expect(within(dialog).getByText('Сума для клієнта')).toBeInTheDocument()
    expect(within(dialog).getByText(/^100\s000 грн$/)).toBeInTheDocument()
    // 50 000 — усього витрат (20 000 + 30 000) і фінальний прибуток (100 000 − 50 000)
    expect(within(dialog).getByText('Усього витрат')).toBeInTheDocument()
    expect(within(dialog).queryByText(/^56\s000 грн$/)).not.toBeInTheDocument()
    expect(within(dialog).getByText(/^60\s000 грн$/)).toBeInTheDocument() // залишилось отримати
    // полів відсотків у вікні немає
    expect(within(dialog).queryByLabelText(/Націнка, %/)).not.toBeInTheDocument()

    const earnings = await within(dialog).findByTestId('materials-earnings')
    expect(within(earnings).getByText('з них заробіток на матеріалах')).toBeInTheDocument()
    expect(within(earnings).getByText('Заробіток на матеріалах')).toBeInTheDocument() // підсумок
    // подробиці: закупівля, націнка (% чи ціна за од.) → для клієнта, заробіток; підсумки
    expect(
      await within(earnings).findByText(/закупівля 12\s000 грн · \+30 % → для клієнта 15\s600 грн/),
    ).toBeInTheDocument()
    expect(
      within(earnings).getByText(
        /закупівля 8\s000 грн · по 260 грн за мішок → для клієнта 10\s400 грн/,
      ),
    ).toBeInTheDocument()
    expect(within(earnings).getByText(/^\+3\s600 грн$/)).toBeInTheDocument()
    expect(within(earnings).getByText(/^\+2\s400 грн$/)).toBeInTheDocument()
    expect(within(earnings).getByText(/^20\s000 грн$/)).toBeInTheDocument() // закупівля
    expect(within(earnings).getByText(/^26\s000 грн$/)).toBeInTheDocument() // для клієнта
    // заробіток на матеріалах — частина прибутку: 50 000 = 6 000 + 44 000, не 56 000
    expect(within(dialog).getAllByText(/^50\s000 грн$/)).toHaveLength(2) // усього витрат і прибуток
    const parts = within(dialog).getByTestId('profit-parts')
    expect(within(parts).getByText('з них заробіток на матеріалах')).toBeInTheDocument()
    expect(within(parts).getAllByText(/^6\s000 грн$/).length).toBeGreaterThanOrEqual(1)
    expect(within(parts).getByText('Прибуток від решти робіт та послуг')).toBeInTheDocument()
    expect(within(parts).getByText(/^44\s000 грн$/)).toBeInTheDocument()
    expect(within(earnings).queryByText(/^74\s000 грн$/)).not.toBeInTheDocument() // «на роботу» прибрано
    expect(
      within(earnings).getByText(/вже входить у загальний прибуток і не додається повторно/),
    ).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Завершити' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('complete_object', { p_object_id: 'obj-m' }),
    )
  })
})

describe('«Огляд»: заробіток на матеріалах згорнутий, деталі — за бажанням', () => {
  it('згорнуто; матеріали для клієнта більші за загальну суму — попередження', () => {
    wrap(
      <ObjectMoneyList
        objectId="obj-m"
        price={1_000_000}
        materials={1_000_000}
        expenses={0}
        profit={0}
        profitLabel="Очікуваний прибуток"
        profitStyle="headline"
        earnings={{
          amount: 300_000,
          materialsPrice: 1_300_000,
          materialsBase: 1_000_000,
          workShare: -300_000,
        }}
      />,
    )
    const box = screen.getByTestId('materials-earnings')
    expect(box).not.toHaveAttribute('open')
    expect(
      within(box).getByText(/Матеріали для клієнта більші за загальну суму/),
    ).toBeInTheDocument()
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
