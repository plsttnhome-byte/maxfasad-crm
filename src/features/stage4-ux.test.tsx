import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { replenishQty } from '@/lib/calc/stock'
import { formatCount } from '@/lib/format'
import { type Expense, expenseCategoryLabel, groupByCategory } from './expenses/api'
import { ExpenseFormSheet } from './expenses/expense-form'

const insert = vi.fn()
const update = vi.fn()

const DATA: Record<string, unknown[]> = {
  expense_categories: [
    { id: 'cat-rent', name: 'Оренда', sort: 1, requires_title: false, is_hidden: false },
    {
      id: 'cat-tools',
      name: 'Інструменти та дрібні матеріали',
      sort: 2,
      requires_title: true,
      is_hidden: false,
    },
  ],
  v_object_summary: [],
  expenses: [{ category_name: 'Обід бригади' }, { category_name: 'обід бригади' }],
}

function table(name: string) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    neq: () => chain,
    is: () => chain,
    limit: () => chain,
    single: () => Promise.resolve({ data: { id: 'new-id' }, error: null }),
    insert: (v: unknown) => {
      insert(name, v)
      return { ...chain, then: (r: (x: unknown) => void) => r({ error: null }) }
    },
    update: (v: unknown) => {
      update(name, v)
      return { ...chain, then: (r: (x: unknown) => void) => r({ error: null }) }
    },
    then: (resolve: (x: unknown) => void) => resolve({ data: DATA[name] ?? [], error: null }),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name), rpc: vi.fn() }),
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
  insert.mockReset()
  update.mockReset()
})

describe('«Потрібно поповнити»', () => {
  const forms = { one: 'товар', few: 'товари', many: 'товарів' }
  it('кількість товарів — за правилами української мови', () => {
    expect(formatCount(1, forms)).toBe('1 товар')
    expect(formatCount(2, forms)).toBe('2 товари')
    expect(formatCount(4, forms)).toBe('4 товари')
    expect(formatCount(5, forms)).toBe('5 товарів')
    expect(formatCount(11, forms)).toBe('11 товарів')
    expect(formatCount(12, forms)).toBe('12 товарів')
    expect(formatCount(21, forms)).toBe('21 товар')
    expect(formatCount(22, forms)).toBe('22 товари')
    expect(formatCount(0, forms)).toBe('0 товарів')
  })

  it('докупити = мінімум − залишок, точно для дробових', () => {
    expect(replenishQty({ stock_qty: 3, min_stock: 10 })).toBe(7)
    expect(replenishQty({ stock_qty: 0, min_stock: 10 })).toBe(10)
    expect(replenishQty({ stock_qty: 2.375, min_stock: 5 })).toBe(2.625)
    expect(replenishQty({ stock_qty: 0.1, min_stock: 0.3 })).toBe(0.2)
    expect(replenishQty({ stock_qty: 12, min_stock: 10 })).toBe(0)
    expect(replenishQty({ stock_qty: 0, min_stock: null })).toBe(0)
  })
})

describe('разова категорія витрати', () => {
  it('групи: постійні за довідником, разові — за назвою (без урахування регістру)', () => {
    const rows = [
      { id: '1', category_id: null, category_name: 'Штраф' },
      { id: '2', category_id: 'rent', category_name: '' },
      { id: '3', category_id: null, category_name: 'обід бригади' },
      { id: '4', category_id: null, category_name: 'Обід бригади' },
    ]
    const groups = groupByCategory(rows, ['rent'])
    expect(groups.map((g) => g.categoryId ?? g.oneTimeName)).toEqual([
      'rent',
      'обід бригади',
      'Штраф',
    ])
    expect(groups[1]?.items.map((r) => r.id)).toEqual(['3', '4'])
    const names = new Map([['rent', { name: 'Оренда' }]])
    expect(expenseCategoryLabel(rows[0]!, names)).toBe('Штраф')
    expect(expenseCategoryLabel(rows[1]!, names)).toBe('Оренда')
  })

  it('«Разова назва» зберігає назву лише у витраті й не створює категорію', async () => {
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} objectId="general" />)
    fireEvent.click(await screen.findByRole('button', { name: /Разова назва/ }))
    expect(screen.getByText(/у налаштуваннях не з'явиться/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '700' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    expect(await screen.findByText('Вкажіть назву разової категорії')).toBeInTheDocument()
    expect(insert).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Разова категорія'), {
      target: { value: '  Обід бригади ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls).toHaveLength(1)
    expect(insert.mock.calls[0]?.[0]).toBe('expenses')
    expect(insert.mock.calls[0]?.[1]).toMatchObject({
      category_id: null,
      category_name: 'Обід бригади',
      object_id: null,
      amount: '700.00',
    })
  })

  it('постійна категорія — як раніше: category_id і порожня разова назва', async () => {
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} objectId="general" />)
    fireEvent.click(await screen.findByRole('button', { name: /Разова назва/ }))
    fireEvent.change(screen.getByLabelText('Разова категорія'), { target: { value: 'Щось' } })
    fireEvent.click(screen.getByRole('button', { name: 'Оренда' }))
    expect(screen.queryByLabelText('Разова категорія')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '800' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[1]).toMatchObject({ category_id: 'cat-rent', category_name: '' })
  })

  it('зміна разової витрати зберігає її назву', async () => {
    const expense = {
      id: 'exp-1',
      category_id: null,
      category_name: 'Штраф',
      amount: 700,
      object_id: null,
      title: '',
      date: '2026-11-20',
      comment: '',
      cancelled_at: null,
    } as unknown as Expense
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} expense={expense} />)
    const name = await screen.findByLabelText('Разова категорія')
    await waitFor(() => expect(name).toHaveValue('Штраф'))
    expect(screen.getByRole('button', { name: /Разова назва/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '750' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(update.mock.calls[0]?.[1]).toMatchObject({
      category_id: null,
      category_name: 'Штраф',
      amount: '750.00',
    })
  })
})
