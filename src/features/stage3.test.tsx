import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { groupByCategory, uniqueTitles } from './expenses/api'
import { ExpenseFormSheet } from './expenses/expense-form'

const insert = vi.fn()

const DATA: Record<string, unknown[]> = {
  expense_categories: [
    {
      id: 'cat-transport',
      name: 'Транспорт / паливо',
      sort: 2,
      requires_title: false,
      is_hidden: false,
    },
    {
      id: 'cat-tools',
      name: 'Інструменти та дрібні матеріали',
      sort: 4,
      requires_title: true,
      is_hidden: false,
    },
    { id: 'cat-hidden', name: 'Стара категорія', sort: 9, requires_title: false, is_hidden: true },
  ],
  v_object_summary: [
    {
      id: 'obj-1',
      address: 'вул. Шевченка 12',
      client_name: 'Петро',
      price: 100000,
      total_price: 100000,
      cost_total: 2300,
      expenses_total: 2300,
      expected_profit: 97700,
      archived_at: null,
      completed_at: null,
    },
    {
      id: 'obj-arch',
      address: 'Архівна 1',
      client_name: 'Петро',
      price: null,
      total_price: null,
      cost_total: 0,
      expenses_total: 0,
      expected_profit: null,
      archived_at: '2026-11-01T10:00:00Z',
      completed_at: null,
    },
  ],
}

/** Мінімальний «Supabase»: таблиці повертають DATA, запис — успіх. */
function table(name: string) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    neq: () => chain,
    is: () => chain,
    limit: () => chain,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    single: () => Promise.resolve({ data: { id: 'new-id' }, error: null }),
    insert: (v: unknown) => {
      insert(name, v)
      return { ...chain, then: (r: (x: unknown) => void) => r({ error: null }) }
    },
    update: () => chain,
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

beforeEach(() => insert.mockReset())

describe('підказки назв витрат', () => {
  it('без повторів і порожніх, найновіші першими', () => {
    expect(
      uniqueTitles(['Дюбелі 10×160', ' дюбелі  10×160 ', '', 'Сітка', 'Дюбелі 10×160']),
    ).toEqual(['Дюбелі 10×160', 'Сітка'])
  })
})

describe('групування витрат за категоріями', () => {
  it('порядок — як у довіднику, невідомі категорії в кінці', () => {
    const rows = [
      { id: 'a', category_id: 'x' },
      { id: 'b', category_id: 'rent' },
      { id: 'c', category_id: 'transport' },
      { id: 'd', category_id: 'rent' },
    ]
    const groups = groupByCategory(rows, ['transport', 'rent'])
    expect(groups.map((g) => g.categoryId)).toEqual(['transport', 'rent', 'x'])
    expect(groups[1]?.items.map((r) => r.id)).toEqual(['b', 'd'])
  })
})

describe('форма витрати', () => {
  it("рахує прибуток об'єкта після збереження й записує витрату на об'єкт", async () => {
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} objectId="obj-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Зберегти витрату' }))
    expect(await screen.findByText('Виберіть категорію')).toBeInTheDocument()
    expect(insert).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('button', { name: 'Транспорт / паливо' }))
    expect(screen.queryByRole('button', { name: 'Стара категорія' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '1 500,5' } })

    // 100 000 − 2 300 = 97 700 → після 1 500,50: 96 199,50 (показ — до гривні: 96 200 грн)
    const note = (await screen.findByText("Прибуток об'єкта після збереження")).parentElement
      ?.parentElement as HTMLElement
    await waitFor(() => expect(within(note).getByText(/^96\s200\sгрн$/)).toBeInTheDocument())
    expect(within(note).getByText(/97\s700/)).toBeInTheDocument()

    // архівного об'єкта немає серед варіантів
    expect(screen.queryByRole('option', { name: /Архівна 1/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[0]).toBe('expenses')
    expect(insert.mock.calls[0]?.[1]).toMatchObject({
      category_id: 'cat-transport',
      object_id: 'obj-1',
      amount: '1500.50',
      title: '',
    })
  })

  it('питає «що саме купили», якщо цього вимагає категорія', async () => {
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} objectId="obj-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Інструменти та дрібні матеріали' }))
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '350' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    expect(await screen.findByText('Вкажіть, що саме купили')).toBeInTheDocument()
    expect(insert).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Що саме купили'), { target: { value: ' Дюбелі ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[1]).toMatchObject({ title: 'Дюбелі', amount: '350.00' })
  })

  it('категорія без «потрібна назва»: поле «що купили» необов’язкове, витрата зберігається без нього', async () => {
    const tools = DATA.expense_categories![1] as { requires_title: boolean }
    tools.requires_title = false
    DATA.expenses = [{ title: 'Дюбелі 10×160' }] // раніше в категорії вже писали назви
    try {
      wrap(<ExpenseFormSheet open onOpenChange={() => {}} objectId="obj-1" />)
      fireEvent.click(
        await screen.findByRole('button', { name: 'Інструменти та дрібні матеріали' }),
      )
      expect(await screen.findByLabelText("Що саме купили (необов'язково)")).toHaveValue('')
      fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '120' } })
      fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
      await waitFor(() => expect(insert).toHaveBeenCalled())
      expect(insert.mock.calls[0]?.[1]).toMatchObject({
        category_id: 'cat-tools',
        title: '',
        amount: '120.00',
      })
      expect(screen.queryByText('Вкажіть, що саме купили')).not.toBeInTheDocument()
    } finally {
      tools.requires_title = true
      delete DATA.expenses
    }
  })

  it("загальна витрата — без об'єкта і з поясненням, що прибуток об'єктів не змінюється", async () => {
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Транспорт / паливо' }))
    fireEvent.change(screen.getByLabelText('Сума'), { target: { value: '2000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    expect(await screen.findByText(/Виберіть об'єкт або/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText("Об'єкт"), { target: { value: 'general' } })
    expect(await screen.findByText(/не змінює прибуток об'єктів/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти витрату' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[1]).toMatchObject({ object_id: null, amount: '2000.00' })
  })

  it('«+ Нова постійна» створює категорію в кінці списку й вибирає її', async () => {
    wrap(<ExpenseFormSheet open onOpenChange={() => {}} objectId="obj-1" />)
    fireEvent.click(await screen.findByRole('button', { name: /Нова постійна/ }))
    fireEvent.change(screen.getByLabelText('Назва нової категорії'), {
      target: { value: ' Обід бригади ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Додати' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]).toEqual(['expense_categories', { name: 'Обід бригади', sort: 10 }])
  })
})
