import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Expense } from './expenses/api'
import { ExpenseFormSheet } from './expenses/expense-form'
import type { ObjectRow, ObjectSummary } from './objects/api'
import { CompleteObjectDialog, CorrectionsSection, FinalResultSection } from './objects/completion'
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
      total_price: 100000,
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
      date: '2026-11-10',
      created_at: '2026-11-10T10:00:00Z',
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
      date: '2026-11-09',
      created_at: '2026-11-09T10:00:00Z',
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

/** Виправлення вартості робіт 100 000 → 90 000 (рядок v_operations з міграції 20261130153409). */
const PRICE_ROW = {
  ...(DATA.v_operations![0] as Record<string, unknown>),
  id: 'h-price',
  date: '2026-11-28',
  happened_at: '2026-11-28T09:00:00+00:00',
  category_id: null,
  category_name: null,
  title: 'user',
  profit: -10000,
  source_table: 'objects',
  source_id: 'obj-c',
  old_value: 100000,
  new_value: 90000,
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

  it('порядок: робота, оплати, матеріали ▾, інші витрати ▾, собівартість, прибуток', async () => {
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
    const dialog = await screen.findByRole('dialog')
    const text = dialog.textContent ?? ''
    const order = [
      'Загальна сума для клієнта',
      'Отримано оплат',
      'Залишилось отримати',
      'Витрати на матеріали',
      'Інші витрати',
      'Собівартість',
      'Фінальний прибуток',
      'маржа',
    ].map((s) => text.indexOf(s))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(within(dialog).getByText(/^4\s750 грн$/)).toBeInTheDocument()
    // обидва блоки згорнуті; розгортання — за категоріями
    const other = within(dialog).getByText('Інші витрати').closest('details')!
    expect(other).not.toHaveAttribute('open')
    fireEvent.click(within(dialog).getByText('Інші витрати'))
    expect(await within(other).findByText('Транспорт / паливо')).toBeInTheDocument()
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
    price: 100000,
    archived_at: null,
    completed_at: COMPLETED_AT,
    final_price: 100000,
    final_materials_cost: 1650,
    final_expenses_cost: 3100,
    final_profit: 95250,
  } as unknown as ObjectRow

  it('дата завершення — київська, як у фінансах (опівніч і межа місяця)', () => {
    const cases: [string, string][] = [
      ['2026-11-30T21:59:59.999999+00:00', '30.11.2026'], // 23:59:59 за Києвом — ще листопад
      ['2026-11-30T22:00:00.000001+00:00', '01.12.2026'], // 00:00 за Києвом — уже грудень
      ['2026-10-31T22:30:00+00:00', '01.11.2026'], // за UTC ще 31.10, за Києвом 1.11
      ['2026-10-24T21:30:00+00:00', '25.10.2026'], // літній час (UTC+3)
    ]
    for (const [at, shown] of cases) {
      const { unmount } = wrap(<FinalResultSection o={{ ...completed, completed_at: at }} />)
      expect(
        screen.getByText(new RegExp(`завершено\\s+${shown.replace(/\./g, '\\.')}`)),
      ).toBeInTheDocument()
      unmount()
    }
  })

  it('головне — актуальний прибуток (знімок + виправлення +850); знімок — нижче окремо', async () => {
    wrap(<FinalResultSection o={completed} onShowCorrections={() => {}} />)
    // 95 250 при завершенні + 300 (транспорт) + 550 (перерахунок собівартості) = 96 100
    // перша (найбільша) сума картки — актуальний прибуток
    expect((await screen.findAllByText(/^96\s100 грн$/))[0]).toHaveClass('text-[28px]')
    expect(screen.getByText('При завершенні зафіксовано')).toBeInTheDocument()
    expect(screen.getByText(/^95\s250 грн$/)).toBeInTheDocument()
    expect(screen.getByText(/\+850 грн/)).toBeInTheDocument()
    expect(screen.getByText('2 · показати ›')).toBeInTheDocument()
    // прибуток і маржа — лише раз, у верхньому блоці (позначка біля суми): 96 100 / 100 000
    expect(screen.getAllByText(/^96\s100 грн$/)).toHaveLength(1)
    expect(screen.getAllByText('96,1 %')).toHaveLength(1)
    expect(screen.queryByText(/маржа 96,1/)).not.toBeInTheDocument()
    // вартість робіт — лише рядком списку, без «з вартості робіт …» під сумою
    expect(screen.queryByText(/з вартості робіт/)).not.toBeInTheDocument()
    // загальна сума: у блоці «Для клієнта» і рядком «Клієнт платить» у «Мій прибуток»
    expect(screen.getAllByText(/^100\s000 грн$/)).toHaveLength(2)
    expect(screen.getByText('з урахуванням виправлень')).toBeInTheDocument()
  })

  it('деталізація: поточні суми (знімок ± виправлення), блоки згорнуті', async () => {
    wrap(<FinalResultSection o={completed} onShowCorrections={() => {}} />)
    const materials = screen.getByText('Витрати на матеріали').closest('details')!
    const other = screen.getByText('Інші витрати').closest('details')!
    expect(materials).not.toHaveAttribute('open')
    expect(other).not.toHaveAttribute('open')
    // 1 650 − 550 = 1 100; 3 100 − 300 = 2 800; собівартість 3 900
    expect(await within(materials).findByText(/^1\s100 грн$/)).toBeInTheDocument()
    expect(within(other).getByText(/^2\s800 грн$/)).toBeInTheDocument()
    expect(screen.getByText(/^3\s900 грн$/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Витрати на матеріали'))
    expect(materials).toHaveAttribute('open')
    expect(await within(materials).findByText(/Штукатурка/)).toBeInTheDocument()
    expect(within(materials).getByText(/2 мішок/)).toBeInTheDocument()
  })

  it('виправлення вартості в історії: «Вартість робіт 100 000 → 90 000», прибуток один раз', async () => {
    DATA.v_operations!.push(PRICE_ROW)
    try {
      wrap(
        <>
          <FinalResultSection
            o={{ ...completed, price: 90000 } as ObjectRow}
            onShowCorrections={() => {}}
          />
          <CorrectionsSection o={completed} />
        </>,
      )
      // 95 250 + 850 − 10 000 = 86 100 = 90 000 − 1 100 − 2 800
      expect((await screen.findAllByText(/^86\s100 грн$/))[0]).toHaveClass('text-[28px]')
      expect(screen.getAllByText(/^90\s000 грн$/).length).toBeGreaterThan(0)
      expect(screen.getByText('3 · показати ›')).toBeInTheDocument()
      expect(screen.getByText('Загальна сума', { selector: 'li span' })).toBeInTheDocument()
      expect(screen.getByText(/100\s000 грн → 90\s000 грн/)).toBeInTheDocument()
      expect(screen.getAllByText(/−10\s000 грн/).length).toBeGreaterThan(0)
    } finally {
      DATA.v_operations!.pop()
    }
  })

  it('виправити вартість: окрема дія → сума → підтвердження «було → стане» → функція бази', async () => {
    wrap(<FinalResultSection o={completed} onShowCorrections={() => {}} />)
    await screen.findAllByText(/^96\s100 грн$/)
    fireEvent.click(screen.getByRole('button', { name: /Виправити загальну суму/ }))
    const input = await screen.findByLabelText('Правильна загальна сума для клієнта')

    // та сама сума — далі не пускає
    fireEvent.change(input, { target: { value: '100000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/поточна вартість/)

    fireEvent.change(input, { target: { value: '12 000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }))
    const confirm = await screen.findByRole('dialog', { name: 'Виправити загальну суму?' })
    expect(within(confirm).getByText(/^100\s000 грн$/)).toBeInTheDocument()
    expect(within(confirm).getByText(/^12\s000 грн$/)).toBeInTheDocument()
    expect(within(confirm).getByText(/^−88\s000 грн$/)).toBeInTheDocument()
    // 96 100 − 88 000 = 8 100
    expect(within(confirm).getByText(/^8\s100 грн$/)).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()

    // «Назад» — повертає до суми, нічого не змінено
    fireEvent.click(within(confirm).getByRole('button', { name: 'Назад' }))
    expect(await screen.findByLabelText('Правильна загальна сума для клієнта')).toHaveValue(
      '12 000',
    )
    expect(rpc).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Далі' }))
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Виправити загальну суму?' })).getByRole(
        'button',
        { name: 'Так, виправити' },
      ),
    )
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('correct_completed_price', {
        p_object_id: 'obj-c',
        p_new_price: 12000,
      }),
    )
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('архівний завершений об’єкт: дія недоступна з поясненням', () => {
    wrap(
      <FinalResultSection o={{ ...completed, archived_at: '2026-11-25T10:00:00Z' } as ObjectRow} />,
    )
    expect(screen.getByRole('button', { name: /Виправити загальну суму/ })).toBeDisabled()
    expect(screen.getByText(/поверніть його з архіву/)).toBeInTheDocument()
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
