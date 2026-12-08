import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DictionaryPage } from './dictionary-page'
import { DICTIONARIES } from './dictionaries'

const updates = vi.fn()
const deletes = vi.fn()
const CATS = [
  { id: 'work', name: 'Робота', sort: 1, is_hidden: false, requires_title: false },
  { id: 'zero', name: 'Нова категорія', sort: 2, is_hidden: false, requires_title: false },
]
// лічильники використання: «Робота» — 9 витрат і 4 рядки кошторисів, «Нова» — ніде
const USAGE: Record<string, Record<string, number>> = {
  expenses: { work: 9, zero: 0 },
  estimate_lines: { work: 4, zero: 0 },
}

function table(name: string) {
  let eqValue = ''
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (_c: string, v: string) => {
      eqValue = v
      return chain
    },
    update: (patch: unknown) => {
      updates(name, patch)
      return chain
    },
    delete: () => {
      deletes(name)
      return chain
    },
    then: (resolve: (x: unknown) => void) =>
      resolve(
        name === 'expense_categories'
          ? { data: CATS, error: null }
          : { data: null, error: null, count: USAGE[name]?.[eqValue] ?? 0 },
      ),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name) }),
}))

beforeEach(() => {
  updates.mockReset()
  deletes.mockReset()
})

function wrap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DictionaryPage config={DICTIONARIES.categories} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('категорії витрат: приховування з підтвердженням', () => {
  it('використана категорія: показує, де використовується; «Скасувати» нічого не змінює', async () => {
    wrap()
    fireEvent.click(await screen.findByRole('button', { name: 'Сховати: Робота' }))
    expect(await screen.findByText('Сховати «Робота»?')).toBeInTheDocument()
    expect(
      await screen.findByText(
        'Використовується: 9 витрат, 4 рядки кошторисів. Видалити її не можна — лише сховати.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Видалити назавжди' })).not.toBeInTheDocument()
    expect(screen.getByText(/Старі записи збережуть її назву/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Скасувати' }))
    expect(updates).not.toHaveBeenCalled()
    expect(deletes).not.toHaveBeenCalled()
  })

  it('невикористана категорія: підтвердження ховає її (is_hidden = true)', async () => {
    wrap()
    fireEvent.click(await screen.findByRole('button', { name: 'Сховати: Нова категорія' }))
    expect(
      await screen.findByText(/Ще не використовувалась у жодній витраті чи кошторисі/),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Сховати' }))
    await waitFor(() =>
      expect(updates).toHaveBeenCalledWith('expense_categories', { is_hidden: true }),
    )
  })

  it('невикористану категорію можна видалити назавжди', async () => {
    wrap()
    fireEvent.click(await screen.findByRole('button', { name: 'Сховати: Нова категорія' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Видалити назавжди' }))
    await waitFor(() => expect(deletes).toHaveBeenCalledWith('expense_categories'))
    expect(updates).not.toHaveBeenCalled()
  })
})
