import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StockEffectsProvider } from '@/components/shared/stock-effects'
import { errorMessage } from '@/lib/errors'
import { useSaveAdjustment, useSavePurchase, useSaveUsage } from './stock/api'

const rpc = vi.fn()

function table() {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'in', 'eq', 'order']) chain[m] = () => chain
  chain.then = (resolve: (x: unknown) => void) => resolve({ data: [], error: null })
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ rpc, from: () => table() }),
}))

const toastInfo = vi.fn()
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    info: (...a: unknown[]) => toastInfo(...a),
    success: vi.fn(),
    error: vi.fn(),
  }),
}))

const CHANGES = [
  {
    id: 'u1',
    kind: 'usage',
    date: '2026-11-10',
    item: 'Фарба',
    target: 'Буча, вул. Яблунська 41',
    completed: false,
    old: 800,
    new: 950,
  },
  {
    id: 'u2',
    kind: 'usage',
    date: '2026-11-02',
    item: 'Фарба',
    target: 'Завершений',
    completed: true,
    old: 100,
    new: 110,
  },
  {
    id: 's1',
    kind: 'sale',
    date: '2026-11-12',
    item: 'Фарба',
    target: 'ТОВ «Схід»',
    completed: false,
    old: 300,
    new: 330,
  },
]

/** Кнопка, що зберігає використання через справжню мутацію; показує результат. */
function SaveButton() {
  const save = useSaveUsage()
  const [result, setResult] = useState('')
  return (
    <>
      <button
        type="button"
        onClick={() =>
          save
            .mutateAsync({
              values: {
                date: '2026-11-03',
                object_id: 'o',
                item_id: 'it',
                qty: '4',
                comment: '',
              },
            })
            .then(
              () => setResult('збережено'),
              (e: unknown) => setResult(`помилка:${errorMessage(e)}`),
            )
        }
      >
        Зберегти використання
      </button>
      <output>{result}</output>
    </>
  )
}

/** Забута закупівля 05.12: 2 шт. */
function PurchaseButton() {
  const save = useSavePurchase()
  const [result, setResult] = useState('')
  return (
    <>
      <button
        type="button"
        onClick={() =>
          save
            .mutateAsync({
              values: { date: '2026-12-05', item_id: 'it', qty: '2', unit_cost: '20', comment: '' },
            })
            .then(
              () => setResult('збережено'),
              (e: unknown) => setResult(`помилка:${errorMessage(e)}`),
            )
        }
      >
        Зберегти закупівлю
      </button>
      <output>{result}</output>
    </>
  )
}

/** Списання 05.12 заднім числом: 2 шт. */
function WriteOffButton() {
  const save = useSaveAdjustment()
  return (
    <button
      type="button"
      onClick={() =>
        void save
          .mutateAsync({
            item_id: 'it',
            date: '2026-12-05',
            reason: 'writeoff',
            qty: '2',
            unit_cost: null,
            comment: '',
          })
          .catch(() => {})
      }
    >
      Зберегти списання
    </button>
  )
}

function renderWith(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <StockEffectsProvider>{node}</StockEffectsProvider>
    </QueryClientProvider>,
  )
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <StockEffectsProvider>
        <SaveButton />
      </StockEffectsProvider>
    </QueryClientProvider>,
  )
}

const saveCalls = () => rpc.mock.calls.filter(([fn]) => fn === 'save_usage')

beforeEach(() => {
  rpc.mockReset()
  toastInfo.mockReset()
})

describe('підтвердження, якщо зміниться собівартість інших записів', () => {
  it('задня дата: список «було → стане», завершений і продаж пояснено; «Зберегти» — зберігає', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'preview_stock_change'
          ? { data: { changes: CHANGES }, error: null }
          : { data: 'new-id', error: null },
      ),
    )
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти використання' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Зміниться собівартість інших записів',
    })
    // перегляд отримав ті самі параметри, що й збереження
    expect(rpc).toHaveBeenCalledWith('preview_stock_change', {
      p_fn: 'save_usage',
      p_args: expect.objectContaining({ p_date: '2026-11-03', p_qty: '4', p_id: null }),
    })
    expect(saveCalls()).toHaveLength(0)
    expect(dialog).toHaveTextContent(/собівартість 3 записів стане іншою/)
    const rows = within(within(dialog).getByRole('list', { name: 'Що зміниться' }))
      .getAllByRole('listitem')
      .map((li) => (li.textContent ?? '').replace(/\s+/g, ' '))
    expect(rows[0]).toMatch(/Буча, вул\. Яблунська 41.*Фарба, 10\.11\.2026.*800 грн ?→ ?950 грн/)
    expect(rows[1]).toMatch(/Завершений · завершено.*100 грн ?→ ?110 грн/)
    expect(rows[2]).toMatch(/Продаж · ТОВ «Схід».*300 грн ?→ ?330 грн/)
    expect(dialog).toHaveTextContent(/«Виправлення після завершення»/)
    expect(dialog).toHaveTextContent(/Прибуток продажу зміниться в місяці продажу/)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }))
    expect(await screen.findByText('збережено')).toBeInTheDocument()
    expect(saveCalls()).toHaveLength(1)
    expect(saveCalls()[0]?.[1]).toMatchObject({ p_date: '2026-11-03', p_qty: '4' })
  })

  it('«Не зберігати» — нічого не зберігається і повідомлення про помилку немає', async () => {
    rpc.mockResolvedValue({ data: { changes: CHANGES }, error: null })
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти використання' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Не зберігати' }))
    expect(await screen.findByText('помилка:')).toBeInTheDocument()
    expect(saveCalls()).toHaveLength(0)
  })

  it('інші записи не змінюються — без вікна, одразу збереження', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'preview_stock_change'
          ? { data: { changes: [] }, error: null }
          : { data: 'new-id', error: null },
      ),
    )
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти використання' }))
    expect(await screen.findByText('збережено')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(saveCalls()).toHaveLength(1)
  })

  it('перегляд повернув помилку — збереження показує справжню причину від бази', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'preview_stock_change'
          ? { data: { error: 'Не вистачає товару «Фарба»', changes: [] }, error: null }
          : {
              data: null,
              error: { message: 'Не вистачає товару «Фарба»: на 03.11.2026 було б 2' },
            },
      ),
    )
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти використання' }))
    expect(
      await screen.findByText('помилка:Не вистачає товару «Фарба»: на 03.11.2026 було б 2'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('без підтвердження двічі не питає: друге збереження після «Зберегти» йде без вікна', async () => {
    let previews = 0
    rpc.mockImplementation((fn: string) => {
      if (fn === 'preview_stock_change') {
        previews += 1
        return Promise.resolve({ data: { changes: previews === 1 ? CHANGES : [] }, error: null })
      }
      return Promise.resolve({ data: 'new-id', error: null })
    })
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти використання' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Зберегти' }),
    )
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти використання' }))
    await waitFor(() => expect(saveCalls()).toHaveLength(2))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('списання заднім числом змінює собівартість використання: вікно; «Зберегти» — зберігає', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'preview_stock_change'
          ? { data: { changes: [CHANGES[0]] }, error: null }
          : { data: 'new-id', error: null },
      ),
    )
    renderWith(<WriteOffButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти списання' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Зміниться собівартість інших записів',
    })
    expect(dialog).toHaveTextContent(/Буча, вул. Яблунська 41.*800 грн ?→ ?950 грн/)
    expect(dialog).not.toHaveTextContent(/Перерахунок|нестача|порахували/)
    expect(rpc.mock.calls.filter(([fn]) => fn === 'save_stock_adjustment')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }))
    await waitFor(() =>
      expect(rpc.mock.calls.filter(([fn]) => fn === 'save_stock_adjustment')).toHaveLength(1),
    )
    expect(toastInfo).not.toHaveBeenCalled()
  })

  it('закупівля заднім числом без змін інших записів — без вікна й без повідомлень', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'preview_stock_change'
          ? { data: { changes: [] }, error: null }
          : { data: 'new-id', error: null },
      ),
    )
    renderWith(<PurchaseButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти закупівлю' }))
    expect(await screen.findByText('збережено')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(toastInfo).not.toHaveBeenCalled()
  })
})
