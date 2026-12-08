import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fitSize } from '@/lib/image'
import { ClientFormSheet } from './clients/client-form'
import { ObjectFormSheet } from './objects/object-form'
import { type Payment, paymentLabels } from './payments/api'
import { PaymentFormSheet } from './payments/payment-form'

const insert = vi.fn()
const update = vi.fn()

/** Мінімальний «Supabase»: таблиці повертають порожні списки, запис — успіх. */
function table() {
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    single: () => Promise.resolve({ data: { id: 'new-id' }, error: null }),
    insert: (v: unknown) => {
      insert(v)
      return { ...chain, then: (r: (x: unknown) => void) => r({ error: null }) }
    },
    update: (v: unknown) => {
      update(v)
      return chain
    },
    then: (resolve: (x: unknown) => void) => resolve({ data: [], error: null }),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: () => table(), rpc: vi.fn() }),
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

describe('стиснення фото', () => {
  it('зменшує довшу сторону до 1600 і не збільшує малі фото', () => {
    expect(fitSize(4000, 3000)).toEqual({ width: 1600, height: 1200 })
    expect(fitSize(3000, 4000)).toEqual({ width: 1200, height: 1600 })
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitSize(0, 10)).toEqual({ width: 0, height: 0 })
  })
})

describe('підпис оплати', () => {
  const p = (id: string, cancelled = false) =>
    ({ id, cancelled_at: cancelled ? '2026-11-01T10:00:00Z' : null }) as Payment
  it('перша нескасована оплата — «Аванс»', () => {
    expect(paymentLabels([p('a'), p('b')]).get('a')).toBe('Аванс')
    expect(paymentLabels([p('a', true), p('b')]).get('b')).toBe('Аванс')
    expect(paymentLabels([p('a', true)]).size).toBe(0)
  })
})

describe('форма клієнта', () => {
  it("не зберігає без імені й зберігає лише з ім'ям", async () => {
    wrap(<ClientFormSheet open onOpenChange={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Зберегти' }))
    expect(await screen.findByText("Вкажіть ім'я")).toBeInTheDocument()
    expect(insert).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText("Ім'я"), { target: { value: 'Петро Коваль' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[0]).toMatchObject({ name: 'Петро Коваль', phone: '' })
  })
})

describe('форма оплати', () => {
  it('приймає суму у звичному форматі й записує гривні з копійками', async () => {
    wrap(<PaymentFormSheet open onOpenChange={() => {}} objectId="obj-1" />)
    const amount = await screen.findByLabelText('Сума')
    fireEvent.change(amount, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти оплату' }))
    expect(await screen.findByText(/більшу за 0/)).toBeInTheDocument()
    expect(insert).not.toHaveBeenCalled()

    fireEvent.change(amount, { target: { value: '30 000,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти оплату' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[0]).toMatchObject({ object_id: 'obj-1', amount: '30000.50' })
  })
})

describe('форма об’єкта (клієнт необов’язковий, міграція 20261130183804)', () => {
  it('новий об’єкт без клієнта: потрібна лише адреса, client_id = null', async () => {
    wrap(<ObjectFormSheet open onOpenChange={() => {}} />)
    const client = await screen.findByLabelText("Клієнт (необов'язково)")
    expect(client).toHaveValue('')
    expect(screen.getByRole('option', { name: 'Без клієнта' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    expect(await screen.findByText('Вкажіть адресу')).toBeInTheDocument()
    expect(insert).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Адреса'), { target: { value: 'вул. Нова 5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    expect(insert.mock.calls[0]?.[0]).toMatchObject({
      client_id: null,
      address: 'вул. Нова 5',
      name: 'вул. Нова 5',
    })
  })
})
