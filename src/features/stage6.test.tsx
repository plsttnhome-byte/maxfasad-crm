import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Expense } from './expenses/api'
import { ExpenseFormSheet } from './expenses/expense-form'
import type { ObjectRow, ObjectSummary } from './objects/api'
import { CompleteObjectDialog, FinalResultSection } from './objects/completion'
import type { StockRow } from './stock/api'
import { UsageFormSheet } from './stock/usage-form'

const rpc = vi.fn()
const update = vi.fn()
let rpcError: unknown = null

const COMPLETED_AT = '2026-11-20T10:00:00.123456+00:00'
const DATA: Record<string, unknown[]> = {
  v_object_summary: [
    {
      id: 'obj-c',
      address: 'вул. Завершена 1',
      client_name: 'Петро',
      price: 100000,
      cost_total: 4750,
      materials_total: 1650,
      expenses_total: 3100,
      paid: 70000,
      archived_at: null,
      completed_at: COMPLETED_AT,
    },
  ],
  expense_categories: [{ id: 'cat-tr', name: 'Транспорт / паливо', sort: 1, is_hidden: false }],
  items: [
    {
      id: 'item-p',
      name: 'Штукатурка',
      unit: { name: 'мішок' },
      stock_qty: 5,
      avg_cost: 550,
      archived_at: null,
    },
  ],
  expenses: [
    {
      id: 'e-tr',
      object_id: 'obj-c',
      category_id: 'cat-tr',
      category_name: '',
      title: '',
      amount: 1200,
      cancelled_at: null,
    },
  ],
  usages: [
    {
      id: 'u-1',
      object_id: 'obj-c',
      item_id: 'item-p',
      qty: 2,
      total_cost: 1100,
      cancelled_at: null,
      item: { name: 'Штукатурка', unit: { name: 'мішок' } },
    },
  ],
  // рядки «correction» з v_operations — база вже прибрала рядок зміни кількості (без подвійного рахунку)
  v_operations: [
    {
      kind: 'correction',
      id: 'h1',
      date: '2026-11-21',
      happened_at: '2026-11-21T09:00:00+00:00',
      cancelled_at: null,
      cancel_reason: '',
      object_id: 'obj-c',
      object_address: 'вул. Завершена 1',
      party_name: null,
      category_id: 'cat-tr',
      category_name: 'Транспорт / паливо',
      category_key: null,
      item_id: null,
      item_name: null,
      qty: null,
      title: 'user',
      comment: '',
      money_in: 0,
      money_out: 0,
      stock_in: 0,
      stock_out_objects: 0,
      stock_out_sales: 0,
      profit: 300,
      revenue: 0,
      source_table: 'expenses',
      source_id: 'e-tr',
      old_value: 1500,
      new_value: 1200,
    },
    {
      kind: 'correction',
      id: 'h3',
      date: '2026-11-21',
      happened_at: '2026-11-21T09:05:00.000100+00:00',
      cancelled_at: null,
      cancel_reason: '',
      object_id: 'obj-c',
      object_address: 'вул. Завершена 1',
      party_name: null,
      category_id: null,
      category_name: null,
      category_key: null,
      item_id: 'item-p',
      item_name: 'Штукатурка',
      qty: null,
      title: 'recost',
      comment: '',
      money_in: 0,
      money_out: 0,
      stock_in: 0,
      stock_out_objects: 0,
      stock_out_sales: 0,
      profit: 550,
      revenue: 0,
      source_table: 'usages',
      source_id: 'u-1',
      old_value: 1650,
      new_value: 1100,
    },
  ],
}

function table(name: string) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    neq: () => chain,
    is: () => chain,
    in: () => chain,
    gt: () => chain,
    range: () => chain,
    limit: () => chain,
    update: (v: unknown) => {
      update(name, v)
      return { ...chain, then: (r: (x: unknown) => void) => r({ error: null }) }
    },
    then: (resolve: (x: unknown) => void) =>
      resolve({ data: DATA[name] ?? [], error: null, count: (DATA[name] ?? []).length }),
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
      return Promise.resolve({ data: null, error: rpcError })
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
  update.mockReset()
  rpcError = null
})

const activeObject = {
  id: 'obj-a',
  price: 100000,
  completed_at: null,
  archived_at: null,
} as unknown as ObjectRow
const activeSummary = {
  id: 'obj-a',
  materials_total: 1650,
  expenses_total: 3100,
  paid: 70000,
} as unknown as ObjectSummary

describe("вікно завершення об'єкта", () => {
  it('показує підсумок і викликає саме complete_object', async () => {
    wrap(
      <CompleteObjectDialog
        open
        onOpenChange={() => {}}
        o={activeObject}
        summary={activeSummary}
        materialsCount={1}
        onAddMaterials={() => {}}
      />,
    )
    expect(await screen.findByText(/95\s250 грн/)).toBeInTheDocument()
    expect(screen.getByText(/маржа 95,3 %/)).toBeInTheDocument()
    expect(screen.getByText(/30\s000 грн/)).toBeInTheDocument() // залишилось отримати
    expect(screen.getByText(/Перевірте матеріали/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Завершити' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('complete_object', { p_object_id: 'obj-a' }),
    )
  })

  it('«Додати матеріали» веде до форми матеріалів', async () => {
    const onAdd = vi.fn()
    wrap(
      <CompleteObjectDialog
        open
        onOpenChange={() => {}}
        o={activeObject}
        summary={activeSummary}
        materialsCount={0}
        onAddMaterials={onAdd}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Додати матеріали/ }))
    expect(onAdd).toHaveBeenCalled()
  })

  it('помилка завершення — вікно лишається відкритим', async () => {
    rpcError = { code: '23514', message: "Об'єкт уже завершено" }
    const onOpenChange = vi.fn()
    wrap(
      <CompleteObjectDialog
        open
        onOpenChange={onOpenChange}
        o={activeObject}
        summary={activeSummary}
        materialsCount={1}
        onAddMaterials={() => {}}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Завершити' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })
})

describe("завершений об'єкт", () => {
  const completed = {
    id: 'obj-c',
    completed_at: COMPLETED_AT,
    final_price: 100000,
    final_materials_cost: 1650,
    final_expenses_cost: 3100,
    final_profit: 95250,
  } as unknown as ObjectRow

  it('фінальний прибуток 🔒 і виправлення +850 з v_operations', async () => {
    wrap(<FinalResultSection o={completed} />)
    expect(screen.getAllByText(/95\s250 грн/).length).toBeGreaterThan(0)
    expect(screen.getByText(/зафіксовано/)).toBeInTheDocument()
    // +300 (транспорт) + 550 (перерахунок собівартості); рядок кількості не рахується
    expect(await screen.findByText(/\+850 грн/)).toBeInTheDocument()
    expect(screen.getByText(/· 2 ·/)).toBeInTheDocument()
  })

  it("витрата завершеного об'єкта: лише сума, у базу йде лише amount", async () => {
    const expense = {
      id: 'e-tr',
      object_id: 'obj-c',
      category_id: 'cat-tr',
      category_name: '',
      title: '',
      amount: 1500,
      date: '2026-10-12',
      comment: 'бус',
      cancelled_at: null,
    } as unknown as Expense
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} expense={expense} />)
    expect(await screen.findByText(/можна змінити лише суму/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Разова назва/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Дата')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '1200' } })
    expect(await screen.findByText(/\+300 грн/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(update.mock.calls[0]).toEqual(['expenses', { amount: '1200.00' }])
  })

  it("матеріал завершеного об'єкта: лише кількість, решта як була", async () => {
    const usage = {
      id: 'u-1',
      kind: 'usage',
      object_id: 'obj-c',
      item_id: 'item-p',
      item_name: 'Штукатурка',
      unit_name: 'мішок',
      qty: 3,
      amount: 1650,
      date: '2026-10-12',
      comment: '',
      cancelled_at: null,
    } as unknown as StockRow
    wrap(<UsageFormSheet open onOpenChange={() => {}} usage={usage} />)
    expect(await screen.findByText(/можна змінити лише кількість/)).toBeInTheDocument()
    expect(screen.queryByLabelText("Об'єкт")).not.toBeInTheDocument()
    const qty = await screen.findByLabelText('Фактично використано, мішок')
    fireEvent.change(qty, { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]).toEqual([
      'save_usage',
      expect.objectContaining({
        p_id: 'u-1',
        p_object_id: 'obj-c',
        p_item_id: 'item-p',
        p_qty: '2',
        p_date: '2026-10-12',
        p_comment: '',
      }),
    ])
  })
})
