import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EstimateTab } from './estimate/estimate-tab'
import { EstimateLineSheet } from './estimate/line-form'
import type { ObjectRow } from './objects/api'

const calls = vi.fn()

const LINES = [
  {
    id: 'c1',
    object_id: 'o1',
    section: 'client',
    sort: 0,
    name: 'Утеплення фасаду',
    unit: 'м²',
    qty: 12.5,
    price: 340.4,
    item_id: null,
    category_id: null,
    amount: 4255,
    created_at: '2026-11-01T10:00:00Z',
  },
  {
    id: 'm1',
    object_id: 'o1',
    section: 'material',
    sort: 0,
    name: '',
    unit: '',
    qty: 4,
    price: 550,
    item_id: 'plaster',
    category_id: null,
    amount: 2200,
    created_at: '2026-11-01T10:00:00Z',
  },
  {
    id: 'e1',
    object_id: 'o1',
    section: 'expense',
    sort: 0,
    name: '',
    unit: '',
    qty: null,
    price: null,
    item_id: null,
    category_id: 'rent',
    amount: 1000,
    created_at: '2026-11-01T10:00:00Z',
  },
  {
    id: 'e2',
    object_id: 'o1',
    section: 'expense',
    sort: 1,
    name: 'Риштування',
    unit: '',
    qty: null,
    price: null,
    item_id: null,
    category_id: null,
    amount: 3000,
    created_at: '2026-11-01T10:00:00Z',
  },
]

const DATA: Record<string, unknown> = {
  estimate_lines: LINES,
  v_object_plan_vs_fact: [
    {
      object_id: 'o1',
      kind: 'material',
      key: 'plaster',
      item_id: 'plaster',
      category_id: null,
      one_time_name: null,
      plan_qty: 4,
      plan_amount: 2200,
      fact_qty: 2,
      fact_amount: 1100,
    },
    {
      object_id: 'o1',
      kind: 'expense',
      key: 'rent',
      item_id: null,
      category_id: 'rent',
      one_time_name: null,
      plan_qty: null,
      plan_amount: 1000,
      fact_qty: null,
      fact_amount: 800,
    },
    {
      object_id: 'o1',
      kind: 'expense',
      key: 'transport',
      item_id: null,
      category_id: 'transport',
      one_time_name: null,
      plan_qty: null,
      plan_amount: 1000,
      fact_qty: null,
      fact_amount: 1200,
    },
    {
      object_id: 'o1',
      kind: 'expense',
      key: 'once:риштування',
      item_id: null,
      category_id: null,
      one_time_name: 'Риштування',
      plan_qty: null,
      plan_amount: 3000,
      fact_qty: null,
      fact_amount: 2900,
    },
    {
      object_id: 'o1',
      kind: 'expense',
      key: 'once:вивіз сміття',
      item_id: null,
      category_id: null,
      one_time_name: 'Вивіз сміття',
      plan_qty: null,
      plan_amount: null,
      fact_qty: null,
      fact_amount: 900,
    },
  ],
  items: [
    {
      id: 'plaster',
      name: 'Штукатурка',
      unit: { name: 'мішок' },
      stock_qty: 5,
      avg_cost: 600,
      archived_at: null,
      group_name: '',
    },
  ],
  expense_categories: [
    { id: 'rent', name: 'Оренда', sort: 1, is_hidden: false },
    { id: 'transport', name: 'Транспорт / паливо', sort: 2, is_hidden: false },
  ],
  units: [{ id: 'u1', name: 'м²', sort: 1, is_hidden: false }],
  app_settings: { company_name: 'MaxFasad', phone: '+380 00 000 00 00', logo_path: null },
  v_object_summary: [],
}

function table(name: string) {
  const result = () => ({ data: DATA[name] ?? [], error: null })
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    single: () => chain,
    insert: (v: unknown) => {
      calls('insert', name, v)
      return chain
    },
    update: (v: unknown) => {
      calls('update', name, v)
      return chain
    },
    delete: () => {
      calls('delete', name)
      return chain
    },
    then: (resolve: (x: unknown) => void) => resolve(result()),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name) }),
}))

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const base = {
  id: 'o1',
  address: 'вул. Тестова 1',
  price: 100000,
  archived_at: null,
  completed_at: null,
  final_profit: null,
  estimate_approved_at: null,
  estimate_changed_at: '2026-11-01T10:00:00.000001+00:00',
} as unknown as ObjectRow

beforeEach(() => calls.mockReset())

describe('вкладка «Кошторис»', () => {
  it('для клієнта: сума, «Не погоджено», вартість робіт ставиться з показаною сумою', async () => {
    wrap(<EstimateTab o={base} clientName="Петро" />)
    expect((await screen.findAllByText('Утеплення фасаду')).length).toBe(2) // список + друк
    expect(screen.getByText('Не погоджено')).toBeInTheDocument()
    const take = screen.getByRole('button', { name: /Встановити вартість робіт 4\s255 грн/ })
    fireEvent.click(take)
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith('update', 'objects', { price: '4255.00' }),
    )
    fireEvent.click(screen.getByRole('button', { name: /Погоджено з клієнтом/ }))
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith('update', 'objects', {
        estimate_approved_at: expect.any(String),
      }),
    )
  })

  it('змінено після погодження → мітка й «Погодити повторно»', async () => {
    const o = {
      ...base,
      estimate_approved_at: '2026-11-02T10:00:00.000001+00:00',
      estimate_changed_at: '2026-11-02T10:00:00.000002+00:00',
    } as ObjectRow
    wrap(<EstimateTab o={o} clientName="Петро" />)
    expect(await screen.findByText(/Змінено після погодження/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Погодити повторно/ })).toBeInTheDocument()
  })

  it('погоджено й без змін → «Погоджено дата», кнопки погодження немає', async () => {
    const o = {
      ...base,
      estimate_approved_at: '2026-11-02T10:00:00+00:00',
      estimate_changed_at: '2026-11-01T10:00:00+00:00',
    } as ObjectRow
    wrap(<EstimateTab o={o} clientName="Петро" />)
    expect(await screen.findByText(/Погоджено 02\.11\.2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Погод/ })).not.toBeInTheDocument()
  })

  it('план / факт: перевитрата, економія, разові категорії за назвою, «не було в плані»', async () => {
    wrap(<EstimateTab o={base} clientName="Петро" />)
    const section = (await screen.findByText('План / факт')).closest('section') as HTMLElement
    await within(section).findByText('Штукатурка')
    expect(within(section).getByText(/план 4 мішок · факт 2 мішок/)).toBeInTheDocument()
    expect(within(section).getByText('Риштування')).toBeInTheDocument()
    expect(within(section).getByText('Вивіз сміття')).toBeInTheDocument()
    expect(within(section).getByText('не було в плані')).toBeInTheDocument()
    expect(within(section).getAllByText(/перевитрата/).length).toBeGreaterThan(0)
    expect(within(section).getAllByText(/економія/).length).toBeGreaterThan(0)
    // план 2 200 + 1 000 + 1 000 + 3 000 = 7 200; факт 1 100 + 800 + 1 200 + 2 900 + 900 = 6 900
    expect(within(section).getByText('7 200 грн')).toBeInTheDocument()
    expect(within(section).getByText('6 900 грн')).toBeInTheDocument()
    expect(within(section).getByText('92 800 грн')).toBeInTheDocument()
    expect(within(section).getByText('93 100 грн')).toBeInTheDocument()
  })

  it('друк містить лише частину для клієнта', async () => {
    wrap(<EstimateTab o={base} clientName="Петро" />)
    const print = await screen.findByTestId('estimate-print')
    expect(within(print).getByText('Утеплення фасаду')).toBeInTheDocument()
    expect(within(print).getByText(/Замовник: Петро/)).toBeInTheDocument()
    expect(within(print).queryByText(/Штукатурка|Оренда|Риштування|План|факт/)).toBeNull()
  })

  it("завершений об'єкт: лише перегляд і окремо фінальний прибуток 🔒", async () => {
    const o = { ...base, completed_at: '2026-10-15T10:00:00Z', final_profit: 95250 } as ObjectRow
    wrap(<EstimateTab o={o} clientName="Петро" />)
    expect(await screen.findByText(/кошторис лише для перегляду/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Рядок/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Погод|Встановити/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Друк/ })).toBeInTheDocument()
    expect(await screen.findByText(/Фінальний прибуток \(зафіксовано\)/)).toBeInTheDocument()
    expect(screen.getByText('95 250 грн')).toBeInTheDocument()
    // різниця з фактом зараз: 93 100 − 95 250
    expect(screen.getByText('−2 150 грн')).toBeInTheDocument()
  })

  it("архівний об'єкт: лише перегляд", async () => {
    const o = { ...base, archived_at: '2026-11-05T10:00:00Z' } as ObjectRow
    wrap(<EstimateTab o={o} clientName="Петро" />)
    expect(
      await screen.findByText(/Об'єкт в архіві: кошторис лише для перегляду/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Рядок|Погод|Встановити/ })).not.toBeInTheDocument()
  })
})

describe('форма рядка кошторису', () => {
  it('для клієнта: перевірка кількості й запис ціни з копійками', async () => {
    wrap(
      <EstimateLineSheet
        open
        onOpenChange={() => {}}
        objectId="o1"
        section="client"
        sectionLines={[]}
        sort={3}
      />,
    )
    fireEvent.change(await screen.findByLabelText('Назва'), { target: { value: 'Відкоси' } })
    fireEvent.change(screen.getByLabelText('Кількість'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Ціна за одиницю'), { target: { value: '150,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    expect(await screen.findByText(/кількість більшу за 0/)).toBeInTheDocument()
    expect(calls).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Кількість'), { target: { value: '10,5' } })
    expect(await screen.findByText('1 580 грн')).toBeInTheDocument() // 1 580,25 — показ до гривні
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith('insert', 'estimate_lines', {
        name: 'Відкоси',
        unit: '',
        qty: '10.5',
        price: '150.50',
        item_id: null,
        category_id: null,
        object_id: 'o1',
        section: 'client',
        sort: 3,
      }),
    )
  })

  it('матеріал: ціна підставляється з поточної собівартості складу', async () => {
    wrap(
      <EstimateLineSheet
        open
        onOpenChange={() => {}}
        objectId="o1"
        section="material"
        sectionLines={[]}
        sort={0}
      />,
    )
    const select = await screen.findByLabelText('Товар')
    await within(select).findByText(/Штукатурка/)
    fireEvent.change(select, { target: { value: 'plaster' } })
    expect(screen.getByLabelText('Ціна за од., грн')).toHaveValue('600')
    fireEvent.change(screen.getByLabelText('Кількість, мішок'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith(
        'insert',
        'estimate_lines',
        expect.objectContaining({
          section: 'material',
          item_id: 'plaster',
          qty: '4',
          price: '600',
        }),
      ),
    )
  })

  it('витрата з разовою назвою: category_id = null, назва й сума', async () => {
    wrap(
      <EstimateLineSheet
        open
        onOpenChange={() => {}}
        objectId="o1"
        section="expense"
        sectionLines={[]}
        sort={0}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Разова назва/ }))
    fireEvent.change(screen.getByLabelText('Разова категорія'), {
      target: { value: ' Риштування ' },
    })
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '3 000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith(
        'insert',
        'estimate_lines',
        expect.objectContaining({
          section: 'expense',
          category_id: null,
          name: 'Риштування',
          amount: '3000.00',
          qty: null,
          price: null,
        }),
      ),
    )
  })
})
