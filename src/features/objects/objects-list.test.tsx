import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { ObjectsPage } from './objects-pages'

const base = {
  name: null,
  client_name: 'ТОВ «Тест»',
  price: 10000,
  left_to_pay: 0,
  created_at: '2026-01-01T00:00:00Z',
}
const ROWS: Record<string, unknown[]> = {
  v_object_summary: [
    {
      ...base,
      id: 'a',
      address: 'Київ, вул. Активна 1',
      status_id: 's1',
      status_name: 'В роботі',
      completed_at: null,
      archived_at: null,
    },
    {
      ...base,
      id: 'c',
      address: 'Київ, вул. Завершена 2',
      status_id: 's2',
      status_name: 'Завершено',
      completed_at: '2026-02-01T00:00:00Z',
      archived_at: null,
    },
    {
      ...base,
      id: 'r',
      address: 'Київ, вул. Архівна 3',
      status_id: 's1',
      status_name: 'В роботі',
      completed_at: null,
      archived_at: '2026-03-01T00:00:00Z',
    },
  ],
  object_statuses: [
    { id: 's1', name: 'В роботі', sort: 1, is_hidden: false, is_completed: false },
    { id: 's2', name: 'Завершено', sort: 2, is_hidden: false, is_completed: true },
  ],
}

function table(name: string) {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    then: (resolve: (x: unknown) => void) => resolve({ data: ROWS[name] ?? [], error: null }),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name), rpc: vi.fn() }),
}))

function wrap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ObjectsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('список об’єктів: статус у рядку — лише там, де він щось розрізняє', () => {
  it('«Активні» (один робочий статус) і «Завершені» — лише клієнт; «Архів» — клієнт · статус', async () => {
    wrap()
    expect(await screen.findByText('Київ, вул. Активна 1')).toBeInTheDocument()
    expect(screen.getByText('ТОВ «Тест»')).toBeInTheDocument()
    expect(screen.queryByText(/· В роботі/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Завершені/ }))
    expect(await screen.findByText('Київ, вул. Завершена 2')).toBeInTheDocument()
    expect(screen.queryByText(/· Завершено/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /Архів/ }))
    expect(await screen.findByText('Київ, вул. Архівна 3')).toBeInTheDocument()
    expect(screen.getByText('ТОВ «Тест» · В роботі')).toBeInTheDocument()
  })
})
