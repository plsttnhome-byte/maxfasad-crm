import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, Link, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PageHeader } from '@/components/shared/page'
import { backState, useBack } from '@/lib/back'
import { type ObjectRow, type ObjectSummary, objectLabel } from './objects/api'
import { CostsTab } from './objects/costs-tab'
import { ObjectPage } from './objects/objects-pages'

const rpc = vi.fn()
const update = vi.fn()

const LONG_NAME =
  'Об’єднання співвласників багатоквартирного будинку «Липки 12» Шевченківського району'
const DATA: Record<string, unknown[]> = {
  // завершений об'єкт для картки (оплати після завершення, шапка)
  objects: [
    {
      id: 'done',
      client_id: 'cl',
      address: 'вул. Завершена 1',
      name: 'вул. Завершена 1',
      price: 12000,
      total_price: 12000,
      completed_at: '2026-11-20T10:00:00Z',
      archived_at: null,
      final_price: 12000,
      final_materials_cost: 0,
      final_expenses_cost: 1000,
      final_profit: 11000,
      facade_area_m2: 120,
      start_date: '2026-10-01',
      work_notes: '',
    },
  ],
  clients: [{ id: 'cl', name: LONG_NAME, phone: '+38 (067) 123-45-67' }],
  v_object_summary: [
    {
      id: 'done',
      status_name: 'Завершено',
      paid: 5000,
      cost_total: 1000,
      expenses_total: 1000,
      materials_total: 0,
    },
  ],
  client_payments: [
    {
      id: 'p-1',
      object_id: 'done',
      date: '2026-11-25',
      created_at: '2026-11-25T10:00:00Z',
      amount: 5000,
      comment: 'після завершення',
      cancelled_at: null,
      cancel_reason: '',
    },
  ],
  expense_categories: [
    { id: 'cat-work', name: 'Робота', sort: 1, is_hidden: false },
    { id: 'cat-tr', name: 'Транспорт / паливо', sort: 2, is_hidden: false },
  ],
  usages: [
    {
      id: 'u-1',
      date: '2026-11-05',
      created_at: '2026-11-05T09:00:00Z',
      object_id: 'obj',
      item_id: 'eps',
      qty: 40,
      total_cost: 3040,
      comment: '',
      cancelled_at: null,
      cancel_reason: '',
      item: { name: 'Пінопласт ПСБ-С 25', unit: { name: 'лист' } },
    },
    {
      id: 'u-old',
      date: '2026-11-01',
      created_at: '2026-11-01T09:00:00Z',
      object_id: 'obj',
      item_id: 'glue',
      qty: 3,
      total_cost: 900,
      comment: '',
      cancelled_at: '2026-11-02T09:00:00Z',
      cancel_reason: 'помилка',
      item: { name: 'Клей', unit: { name: 'мішок' } },
    },
  ],
  expenses: [
    {
      id: 'e-work',
      date: '2026-11-12',
      created_at: '2026-11-12T09:00:00Z',
      object_id: 'obj',
      category_id: 'cat-work',
      category_name: '',
      title: 'Бригада, 1-й етап',
      comment: '',
      amount: 12000,
      cancelled_at: null,
      cancel_reason: '',
    },
    {
      id: 'e-tr',
      date: '2026-11-03',
      created_at: '2026-11-03T09:00:00Z',
      object_id: 'obj',
      category_id: 'cat-tr',
      category_name: '',
      title: '',
      comment: '',
      amount: 800,
      cancelled_at: null,
      cancel_reason: '',
    },
  ],
}

function table(name: string) {
  const chain: Record<string, unknown> = {}
  for (const m of [
    'select',
    'order',
    'eq',
    'neq',
    'is',
    'in',
    'gt',
    'gte',
    'lte',
    'range',
    'limit',
  ]) {
    chain[m] = () => chain
  }
  chain.update = (v: unknown) => {
    update(name, v)
    return { eq: () => ({ then: (r: (x: unknown) => void) => r({ error: null }) }) }
  }
  chain.maybeSingle = () => Promise.resolve({ data: (DATA[name] ?? [])[0] ?? null, error: null })
  chain.then = (resolve: (x: unknown) => void) =>
    resolve({ data: DATA[name] ?? [], error: null, count: (DATA[name] ?? []).length })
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

beforeEach(() => {
  rpc.mockReset()
  update.mockReset()
})

const object = {
  id: 'obj',
  address: 'вул. Лісова 3',
  price: 60000,
  total_price: 60000,
  completed_at: null,
  archived_at: null,
} as unknown as ObjectRow
const summary = {
  id: 'obj',
  cost_total: 15840,
  materials_total: 3040,
  expenses_total: 12800,
} as unknown as ObjectSummary

function renderTab(o = object, path = '/objects/obj?tab=expenses') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(
    [{ path: '/objects/:id', element: <CostsTab o={o} summary={summary} /> }],
    { initialEntries: [path] },
  )
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

const rows = async () => {
  const list = await screen.findByRole('list', { name: "Витрати об'єкта" })
  return within(list)
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '')
}

describe('вкладка «Витрати» об’єкта', () => {
  it('підсумок угорі й кнопки додавання; єдиний список — новіші першими, скасовані сховано', async () => {
    renderTab()
    const top = screen.getByRole('region', { name: 'Підсумок витрат' })
    expect(within(top).getByText(/15\s840 грн/)).toBeInTheDocument()
    expect(within(top).getByText(/3\s040 грн/)).toBeInTheDocument()
    expect(within(top).getByText(/12\s800 грн/)).toBeInTheDocument()
    expect(within(top).getByRole('button', { name: /Матеріал/ })).toBeEnabled()
    expect(within(top).getByRole('button', { name: /Витрата/ })).toBeEnabled()

    const list = await rows()
    expect(list).toHaveLength(3)
    expect(list[0]).toMatch(/Робота.*Бригада, 1-й етап.*12\.11\.2026.*12\s000 грн/)
    expect(list[1]).toMatch(
      /Пінопласт ПСБ-С 25.*Матеріал зі складу.*40 лист.*05\.11\.2026.*3\s040 грн/,
    )
    expect(list[2]).toMatch(/Транспорт \/ паливо.*Інша витрата.*03\.11\.2026.*800 грн/)

    // скасовані — окремим згорнутим блоком під списком, активний список не змінюється
    const toggle = screen.getByRole('button', { name: 'Скасовані операції (1)' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('list', { name: 'Скасовані записи' })).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(await rows()).toHaveLength(3)
    const gone = within(screen.getByRole('list', { name: 'Скасовані записи' })).getAllByRole(
      'listitem',
    )
    expect(gone.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/Клей.*Скасовано.*3 мішок.*01\.11\.2026.*900 грн/),
    ])
  })

  it('фільтри: Матеріали / Інші витрати з лічильниками; фільтр — у адресі', async () => {
    const router = renderTab()
    await rows()
    const tabs = screen.getByRole('tablist', { name: 'Які витрати показати' })
    expect(within(tabs).getByRole('tab', { name: /^Усі\s*3$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    fireEvent.click(within(tabs).getByRole('tab', { name: /^Матеріали\s*1$/ }))
    expect(await rows()).toEqual([expect.stringMatching(/Пінопласт/)])
    expect(router.state.location.search).toBe('?tab=expenses&f=materials')

    fireEvent.click(within(tabs).getByRole('tab', { name: /^Інші витрати\s*2$/ }))
    const other = await rows()
    expect(other).toHaveLength(2)
    expect(other.join()).not.toMatch(/Пінопласт/)
  })

  it('старе посилання ?tab=materials відкриває фільтр «Матеріали»', async () => {
    renderTab(object, '/objects/obj?tab=materials')
    expect(await rows()).toEqual([expect.stringMatching(/Пінопласт/)])
  })

  it('меню рядка: «Скасувати» матеріал — наявне підтвердження і cancel_usage', async () => {
    renderTab()
    await rows()
    fireEvent.pointerDown(screen.getByRole('button', { name: /Дії: Пінопласт/ }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скасувати' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/собівартість об'єкта зменшиться/)).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText(/Причина/), { target: { value: 'двічі' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати запис' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('cancel_usage', { p_id: 'u-1', p_reason: 'двічі' }),
    )
  })

  it('меню рядка: «Скасувати» витрату — наявне підтвердження і запис скасування', async () => {
    renderTab()
    await rows()
    fireEvent.pointerDown(screen.getByRole('button', { name: /Дії: Транспорт/ }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скасувати' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати витрату' }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        'expenses',
        expect.objectContaining({ cancel_reason: '' }),
      ),
    )
  })

  const plainText = (el: HTMLElement) => (el.textContent ?? '').replace(/[  ]/g, ' ')

  it("завершений об'єкт: скасування матеріалу й витрати — фінальний прибуток не зміниться, різниця у «Виправлення»", async () => {
    const saved = DATA.v_object_summary ?? []
    DATA.v_object_summary = [...saved, { id: 'obj', completed_at: '2026-11-20T10:00:00Z' }]
    try {
      renderTab({ ...object, completed_at: '2026-11-20T10:00:00Z' } as ObjectRow)
      await rows()
      // матеріал (Пінопласт, 3 040 грн)
      fireEvent.pointerDown(screen.getByRole('button', { name: /Дії: Пінопласт/ }), { button: 0 })
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Скасувати' }))
      let dialog = await screen.findByRole('dialog')
      await waitFor(() =>
        expect(plainText(dialog)).toMatch(
          /об'єкт завершено — його фінальний прибуток не зміниться\. Різниця \+3 040 грн піде у «Виправлення завершених об'єктів» за \S+\. Кількість знову рахується на складі\./,
        ),
      )
      expect(dialog).not.toHaveTextContent(/собівартість об'єкта зменшиться/)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Ні' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

      // витрата (Транспорт, 800 грн)
      fireEvent.pointerDown(screen.getByRole('button', { name: /Дії: Транспорт/ }), { button: 0 })
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Скасувати' }))
      dialog = await screen.findByRole('dialog')
      expect(plainText(dialog)).toMatch(
        /об'єкт завершено — його фінальний прибуток не зміниться\. Різниця \+800 грн піде у «Виправлення завершених об'єктів» за \S+\. Сума більше не рахується у «витрачено грошей»\./,
      )
      expect(dialog).not.toHaveTextContent(/прибуток об'єкта зросте/)
    } finally {
      DATA.v_object_summary = saved
    }
  })

  it('меню рядка: «Змінити» відкриває наявну форму витрати з її сумою', async () => {
    renderTab()
    await rows()
    fireEvent.pointerDown(screen.getByRole('button', { name: /Дії: Робота/ }), { button: 0 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Змінити' }))
    const form = await screen.findByRole('dialog')
    expect(within(form).getByDisplayValue(/12\s?000/)).toBeInTheDocument()
  })

  it('завершений об’єкт: додавання вимкнене з поясненням, меню рядка лишається', async () => {
    renderTab({ ...object, completed_at: '2026-11-20T10:00:00Z' } as ObjectRow)
    await rows()
    const top = screen.getByRole('region', { name: 'Підсумок витрат' })
    expect(within(top).getByRole('button', { name: /Матеріал/ })).toBeDisabled()
    expect(within(top).getByRole('button', { name: /Витрата/ })).toBeDisabled()
    expect(within(top).getByText(/нових записів немає/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Дії: Робота/ })).toBeInTheDocument()
  })
})

describe('«Витрати»: кілька записів одного товару — одна група (лише відображення)', () => {
  const glue = (id: string, date: string, qty: number, total: number) => ({
    id,
    date,
    created_at: `${date}T09:00:00Z`,
    object_id: 'obj',
    item_id: 'glue',
    qty,
    total_cost: total,
    comment: '',
    cancelled_at: null,
    cancel_reason: '',
    item: { name: 'Клей', unit: { name: 'мішок' } },
  })
  const original = DATA.usages ?? []
  beforeEach(() => {
    DATA.usages = [
      ...original,
      glue('g-1', '2026-11-04', 1.5, 150),
      glue('g-2', '2026-11-05', 1.5, 174.32),
    ]
    return () => {
      DATA.usages = original
    }
  })

  it('згорнутий рядок: разом кількість, скільки записів, період і сума; розгортається', async () => {
    renderTab()
    const list = await rows()
    expect(list).toHaveLength(4)
    const group = screen.getByRole('button', { name: /^Клей/ })
    expect(group).toHaveAttribute('aria-expanded', 'false')
    expect(group.textContent).toMatch(/3\sмішок · 2\sзаписи · 04\.11–05\.11\.2026.*324 грн/)
    expect(screen.queryByRole('list', { name: 'Записи: Клей' })).not.toBeInTheDocument()

    fireEvent.click(group)
    expect(group).toHaveAttribute('aria-expanded', 'true')
    const nested = within(screen.getByRole('list', { name: 'Записи: Клей' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '')
    expect(nested).toHaveLength(2)
    expect(nested[0]).toMatch(/05\.11\.2026.*1,5 мішок.*174 грн/)
    expect(nested[1]).toMatch(/04\.11\.2026.*1,5 мішок.*150 грн/)
  })

  it('лічильники фільтрів рахують групу як 1', async () => {
    renderTab()
    await rows()
    const tabs = screen.getByRole('tablist', { name: 'Які витрати показати' })
    expect(within(tabs).getByRole('tab', { name: /^Усі\s*4$/ })).toBeInTheDocument()
    expect(within(tabs).getByRole('tab', { name: /^Матеріали\s*2$/ })).toBeInTheDocument()
    expect(within(tabs).getByRole('tab', { name: /^Інші витрати\s*2$/ })).toBeInTheDocument()
  })

  it('«Скасувати» в групі — лише цей запис (його id)', async () => {
    renderTab()
    await rows()
    fireEvent.click(screen.getByRole('button', { name: /^Клей/ }))
    const nested = screen.getByRole('list', { name: 'Записи: Клей' })
    const menus = within(nested).getAllByRole('button', { name: /Дії: Клей/ })
    expect(menus).toHaveLength(2)
    fireEvent.pointerDown(menus[1]!, { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скасувати' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Причина/), { target: { value: 'двічі' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати запис' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('cancel_usage', { p_id: 'g-1', p_reason: 'двічі' }),
    )
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('«Змінити» в групі відкриває форму саме цього запису', async () => {
    renderTab()
    await rows()
    fireEvent.click(screen.getByRole('button', { name: /^Клей/ }))
    const nested = screen.getByRole('list', { name: 'Записи: Клей' })
    fireEvent.pointerDown(within(nested).getAllByRole('button', { name: /Дії: Клей/ })[0]!, {
      button: 0,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Змінити' }))
    const form = await screen.findByRole('dialog')
    expect(within(form).getByDisplayValue('2026-11-05')).toBeInTheDocument()
  })

  it('скасовані — лише в окремому блоці, кожне скасування окремо; групи їх не містять', async () => {
    const cancelled = (u: ReturnType<typeof glue>) => ({
      ...u,
      cancelled_at: '2026-11-07T09:00:00Z',
      cancel_reason: 'помилка',
    })
    const mesh = (id: string, date: string) =>
      cancelled({
        ...glue(id, date, 2, 80),
        item_id: 'mesh',
        item: { name: 'Сітка', unit: { name: 'рулон' } },
      })
    DATA.usages = [
      ...(DATA.usages ?? []),
      cancelled(glue('g-c', '2026-11-06', 2, 200)),
      // усі записи товару скасовані
      mesh('m-1', '2026-11-02'),
      mesh('m-2', '2026-11-03'),
    ]
    renderTab()
    const active = await rows()
    // група Клею — лише 2 активні записи; Сітки в активному списку немає
    expect(active.join()).not.toMatch(/Сітка|Скасовано/)
    const group = screen.getByRole('button', { name: /^Клей/ })
    expect(group.textContent).toMatch(/3\sмішок · 2\sзаписи.*324 грн/)
    fireEvent.click(group)
    expect(
      within(screen.getByRole('list', { name: 'Записи: Клей' })).getAllByRole('listitem'),
    ).toHaveLength(2)
    // лічильники вкладок — лише активні рядки
    const tabs = screen.getByRole('tablist', { name: 'Які витрати показати' })
    expect(within(tabs).getByRole('tab', { name: /^Усі\s*4$/ })).toBeInTheDocument()

    // «Усі»: 4 скасовані операції (Клей ×2, Сітка ×2), кожна окремим рядком, без меню дій
    fireEvent.click(screen.getByRole('button', { name: 'Скасовані операції (4)' }))
    const list = screen.getByRole('list', { name: 'Скасовані записи' })
    const gone = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '')
    expect(gone).toHaveLength(4)
    expect(gone.every((t) => /Скасовано/.test(t))).toBe(true)
    expect(gone.filter((t) => /Сітка.*2 рулон/.test(t))).toHaveLength(2)
    expect(gone[0]).toMatch(/Клей.*2 мішок.*06\.11\.2026.*200 грн/)
    expect(within(list).queryByRole('button', { name: /Дії:/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Скасовані операції (4)' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )

    // «Інші витрати»: скасованих інших витрат немає — блоку немає
    fireEvent.click(within(tabs).getByRole('tab', { name: /^Інші витрати/ }))
    expect(screen.queryByRole('button', { name: /Скасовані операції/ })).not.toBeInTheDocument()
    // «Матеріали»: ті самі 4 скасовані матеріали
    fireEvent.click(within(tabs).getByRole('tab', { name: /^Матеріали/ }))
    expect(screen.getByRole('button', { name: 'Скасовані операції (4)' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )

    // вимкнено — скасованих не видно взагалі
    fireEvent.click(screen.getByRole('button', { name: 'Скасовані операції (4)' }))
    expect(screen.queryByText('Скасовано')).not.toBeInTheDocument()
  })

  it('фільтр «Інші витрати» показує лише скасовані інші витрати', async () => {
    const original = DATA.expenses
    DATA.expenses = [
      ...(original ?? []),
      {
        id: 'e-gone',
        date: '2026-11-04',
        created_at: '2026-11-04T09:00:00Z',
        object_id: 'obj',
        category_id: 'cat-tr',
        category_name: '',
        title: 'Таксі',
        comment: '',
        amount: 300,
        cancelled_at: '2026-11-05T09:00:00Z',
        cancel_reason: 'двічі',
      },
    ]
    try {
      renderTab(object, '/objects/obj?tab=expenses&f=other')
      await rows()
      fireEvent.click(screen.getByRole('button', { name: 'Скасовані операції (1)' }))
      const gone = within(screen.getByRole('list', { name: 'Скасовані записи' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent ?? '')
      expect(gone).toEqual([expect.stringMatching(/Транспорт.*Скасовано.*Таксі.*300 грн/)])
      // «Усі»: скасований Клей (матеріал) + скасована витрата
      fireEvent.click(screen.getByRole('tab', { name: /^Усі/ }))
      expect(screen.getByRole('button', { name: 'Скасовані операції (2)' })).toBeInTheDocument()
    } finally {
      DATA.expenses = original ?? []
    }
  })

  it('завершений об’єкт: група розгортається, у записів лишається меню', async () => {
    renderTab({ ...object, completed_at: '2026-11-20T10:00:00Z' } as ObjectRow)
    await rows()
    fireEvent.click(screen.getByRole('button', { name: /^Клей/ }))
    const nested = screen.getByRole('list', { name: 'Записи: Клей' })
    expect(within(nested).getAllByRole('button', { name: /Дії: Клей/ })).toHaveLength(2)
  })
})

describe('«Назад» туди, звідки прийшли', () => {
  function Card() {
    const back = useBack({ to: '/clients', label: 'Клієнти' })
    return <PageHeader title="Картка клієнта" back={back} />
  }
  const routes = [
    {
      path: '/objects/obj',
      element: (
        <Link to="/clients/c1" state={backState('вул. Лісова 3')}>
          до клієнта
        </Link>
      ),
    },
    { path: '/clients/c1', element: <Card /> },
    { path: '/clients', element: <p>Список клієнтів</p> },
  ]

  it('з об’єкта — назва об’єкта, повернення історією (зі станом URL)', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/objects/obj?tab=expenses'] })
    render(<RouterProvider router={router} />)
    fireEvent.click(screen.getByRole('link', { name: 'до клієнта' }))
    const back = await screen.findByRole('link', { name: 'вул. Лісова 3' })
    fireEvent.click(back)
    await waitFor(() => expect(router.state.location.pathname).toBe('/objects/obj'))
    expect(router.state.location.search).toBe('?tab=expenses')
  })

  it('пряме відкриття картки — звичайне «Клієнти» до списку', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/clients/c1'] })
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByRole('link', { name: 'Клієнти' }))
    expect(await screen.findByText('Список клієнтів')).toBeInTheDocument()
  })
})

describe('завершений об’єкт: оплати й шапка', () => {
  function renderObject(path = '/objects/done') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createMemoryRouter([{ path: '/objects/:id', element: <ObjectPage /> }], {
      initialEntries: [path],
    })
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  }

  it('після завершення оплату можна додати у вкладці «Оплати»', async () => {
    renderObject('/objects/done?tab=payments')
    const pay = await screen.findByRole('button', { name: /Оплата/ })
    expect(pay).toBeEnabled()
    fireEvent.click(pay)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('вкладка «Оплати»: кнопка додавання активна, оплата після завершення в списку', async () => {
    renderObject('/objects/done?tab=payments')
    expect(await screen.findByText(/після завершення/)).toBeInTheDocument()
    const add = screen.getAllByRole('button', { name: /Оплата/ })
    expect(add.every((b) => !(b as HTMLButtonElement).disabled)).toBe(true)
  })

  it('шапка: «Подзвонити» немає; смуга клієнта веде в його картку (там телефон)', async () => {
    renderObject()
    const strip = await screen.findByRole('link', { name: LONG_NAME })
    expect(strip).toHaveAttribute('href', '/clients/cl')
    expect(screen.queryByRole('link', { name: /Подзвонити/ })).not.toBeInTheDocument()
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
    // довге ім'я — до 2 рядків, не штовхає стрілку
    expect(within(strip).getByText(LONG_NAME)).toHaveClass('line-clamp-2', 'flex-1')
  })

  it('маржа — компактний показник поруч із головною сумою', async () => {
    renderObject()
    // 11 000 / 12 000 = 91,7 %
    const pct = (await screen.findAllByText('91,7 %'))[0]!
    const badge = pct.closest('span.rounded-full')!
    expect(badge.textContent).toMatch(/^маржа\s*91,7\s%$/)
    // у тому самому рядку, що й велика сума
    expect(within(badge.parentElement!).getByText(/^11\s000 грн$/)).toHaveClass('text-[28px]')
  })

  it('шапка без швидких дій; завершений об’єкт — без кнопки «Завершити»', async () => {
    renderObject()
    await screen.findByRole('link', { name: LONG_NAME })
    expect(screen.getAllByText('Завершено')[0]).toHaveClass('rounded-full') // позначка статусу
    expect(screen.getByText('120 м²')).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: "Розділи об'єкта" })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: "Швидкі дії об'єкта" })).not.toBeInTheDocument()
    for (const name of [/^Оплата$/, /^Витрата$/, /^Матеріали$/, /Завершити/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('активний об’єкт: «Завершити об’єкт» в «Огляді» одразу після очікуваного прибутку', async () => {
    const active = {
      ...(DATA.objects![0] as Record<string, unknown>),
      completed_at: null,
      final_price: null,
      final_materials_cost: null,
      final_expenses_cost: null,
      final_profit: null,
    }
    DATA.objects!.unshift(active)
    try {
      renderObject()
      const expected = await screen.findByRole('heading', { name: 'Очікуваний прибуток' })
      const complete = screen.getByRole('button', { name: /Завершити об'єкт/ })
      expect(complete).toBeEnabled()
      const block = expected.closest('section')!
      expect(
        block.compareDocumentPosition(complete) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      // прибуток — великим нагорі, підсумком розрахунку «= Очікуваний прибуток» і в згорнутому розкладі
      // заробітку (прибуток і решта — націнки тут 0); маржа — один раз: (12 000 − 1 000) / 12 000
      expect(within(block).getAllByText(/^11\s000 грн$/)).toHaveLength(4)
      expect(within(block).getAllByText(/^11\s000 грн$/)[0]).toHaveClass('text-[28px]')
      expect(within(block).getAllByText('91,7 %')).toHaveLength(1)
      expect(within(block).queryByText(/з вартості робіт/)).not.toBeInTheDocument()
      // розрахунок: сума для клієнта − витрати = прибуток
      for (const label of [
        'Загальна сума для клієнта',
        'Витрати на матеріали',
        'Інші витрати',
        'Загальні витрати',
      ]) {
        expect(within(block).getByText(label)).toBeInTheDocument()
      }
      // «= Очікуваний прибуток» у розрахунку (+ заголовок блоку й рядок у розкладі заробітку)
      expect(within(block).getAllByText('Очікуваний прибуток').length).toBeGreaterThanOrEqual(2)
      // компактна контурна кнопка, не на всю ширину
      expect(complete).not.toHaveClass('w-full')
      fireEvent.click(complete)
      expect(await screen.findByRole('dialog', { name: "Завершити об'єкт?" })).toBeInTheDocument()
    } finally {
      DATA.objects!.shift()
    }
  })
})

describe('підпис об’єкта у списках вибору (оплата, витрата, матеріал, кошторис)', () => {
  it('без клієнта — лише адреса, без зайвого «·»', () => {
    expect(objectLabel({ address: 'Київ, вул. Ярославська 22', client_name: null })).toBe(
      'Київ, вул. Ярославська 22',
    )
    expect(objectLabel({ address: 'Буча, вул. Яблунська 41', client_name: 'Наталія Бондар' })).toBe(
      'Буча, вул. Яблунська 41 · Наталія Бондар',
    )
  })
})
