import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { ItemFormSheet } from './stock/item-form'
import { PurchaseFormSheet } from './stock/purchase-form'
import { ItemPage, StockPage } from './stock/stock-pages'

const item = (id: string, name: string, qty: number, value: number, min: number | null) => ({
  id,
  name,
  unit_id: 'u-pc',
  unit: { name: 'шт' },
  group_name: '',
  stock_qty: qty,
  stock_value: value,
  avg_cost: qty ? value / qty : null,
  last_purchase_price: null,
  min_stock: min,
  default_sale_price: null,
  notes: '',
  archived_at: null,
})

const DATA: Record<string, unknown[]> = {
  items: [
    item('p50', 'Пінопласт 50 мм', 90, 3420, 150), // нижче мінімуму
    item('dub', 'Дюбель фасадний', 0, 0, 10), // нижче мінімуму
    item('gl', 'Клей для пінопласту', 62, 17800.5, 30),
  ],
  units: [{ id: 'u-pc', name: 'шт', sort: 1, is_hidden: false }],
  v_stock_history: [
    move('p1', 'purchase', '2026-11-03', 'Клей для пінопласту'),
    move('u1', 'usage', '2026-11-20', 'Клей для пінопласту', 'Буча'),
    move('p2', 'purchase', '2026-10-15', 'Пінопласт 50 мм'),
    move('u2', 'usage', '2026-10-20', 'Пінопласт 50 мм', 'Ірпінь'),
  ],
}

function move(id: string, kind: string, date: string, item: string, address: string | null = null) {
  return {
    id,
    kind,
    date,
    seq: 1,
    item_id: id,
    item_name: item,
    unit_name: 'шт',
    qty: 10,
    unit_cost: 100,
    amount: 1000,
    object_id: null,
    object_address: address,
    comment: null,
    cancelled_at: null,
    cancel_reason: null,
    created_at: `${date}T10:00:00Z`,
    used_after: false,
    sale_id: null,
    buyer: null,
  }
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
  chain.maybeSingle = () => Promise.resolve({ data: null, error: null })
  chain.then = (resolve: (x: unknown) => void) =>
    resolve({ data: DATA[name] ?? [], error: null, count: (DATA[name] ?? []).length })
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name), rpc: vi.fn() }),
}))

function renderStock(url = '/stock') {
  const openQuickAction = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(
    [
      {
        element: <Outlet context={{ openQuickAction }} />,
        children: [{ path: '/stock', element: <StockPage /> }],
      },
    ],
    { initialEntries: [url] },
  )
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { openQuickAction }
}

function wrap(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter([{ path: '/', element: node }])
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe('Склад: шапка й вартість', () => {
  it('у шапці лише заголовок; «Нова закупівля» — одна, у картці вартості складу', async () => {
    const { openQuickAction } = renderStock()
    const header = (await screen.findByRole('heading', { name: 'Склад' })).closest('header')!
    expect(within(header).queryAllByRole('button')).toHaveLength(0)
    const value = await screen.findByText('Вартість складу')
    const buttons = screen.getAllByRole('button', { name: /Нова закупівля/ })
    expect(buttons).toHaveLength(1)
    // кнопка — остання в картці вартості, відокремлена лінією від рядка «Поповнити»
    const card = value.closest('section')!
    expect(card.lastElementChild).toContainElement(buttons[0]!)
    expect(card.lastElementChild).toHaveClass('border-t')
    fireEvent.click(buttons[0]!)
    expect(openQuickAction).toHaveBeenCalledWith('purchase')
  })

  it('дві вкладки «Товари» й «Історія»; в «Історії» кнопки немає, є фільтр «Надходження»', async () => {
    renderStock()
    const tabs = await screen.findAllByRole('tab', { name: /^(Товари|Закупівлі|Історія)$/ })
    expect(tabs.map((t) => t.textContent)).toEqual(['Товари', 'Історія'])
    fireEvent.click(screen.getByRole('tab', { name: 'Історія' }))
    expect(screen.queryByRole('button', { name: /Нова закупівля/ })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Усі' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Надходження' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Списання' })).toBeInTheDocument()
  })

  it('старе посилання ?tab=purchases відкриває «Історію» з фільтром «Надходження»', async () => {
    renderStock('/stock?tab=purchases')
    expect(await screen.findByRole('tab', { name: 'Історія' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('tab', { name: 'Надходження' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('вартість складу — головний показник (сума залишків), підпис «за собівартістю»', async () => {
    renderStock()
    // 3 420 + 0 + 17 800,50 = 21 220,50 → у гривнях 21 221
    const value = await screen.findByText(/^21\s221 грн$/)
    expect(value).toHaveClass('text-[28px]')
    expect(screen.getByText('Вартість складу')).toBeInTheDocument()
    expect(screen.getByText('за собівартістю')).toBeInTheDocument()
  })
})

describe('«Потрібно поповнити» — компактний рядок', () => {
  it('кількість товарів і «Показати» — відкриває список для поповнення', async () => {
    renderStock()
    const row = await screen.findByRole('button', { name: /Потрібно поповнити/ })
    expect(row).toHaveTextContent(/Поповнити:\s*2 товари\s*Показати ›/)
    expect(row).toHaveAccessibleName('Потрібно поповнити: 2 товари. Показати')
    fireEvent.click(row)
    expect(screen.getByRole('tab', { name: /Поповнити/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('коли все в нормі — короткий спокійний рядок без кнопки', async () => {
    const saved = DATA.items ?? []
    DATA.items = [item('gl', 'Клей для пінопласту', 62, 17800.5, 30)]
    try {
      renderStock()
      expect(await screen.findByText(/Усі товари вище мінімального/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Потрібно поповнити/ })).not.toBeInTheDocument()
    } finally {
      DATA.items = saved
    }
  })
})

describe('Форма товару', () => {
  it('«Мінімальний залишок» і «Ціна продажу» — на спільних рядках сітки (поля на одній лінії)', async () => {
    wrap(<ItemFormSheet open onOpenChange={() => {}} />)
    const min = await screen.findByLabelText('Мінімальний залишок')
    const price = screen.getByLabelText('Ціна продажу, грн')
    const pair = min.closest('.grid-rows-\\[auto_auto_auto\\]')!
    expect(pair).toContainElement(price)
    for (const input of [min, price]) {
      expect(input.parentElement).toHaveClass('row-span-3', 'grid-rows-subgrid')
    }
  })
})

describe('Закупівля: новий товар — у тій самій формі товару', () => {
  it('«+ Новий» біля вибору товару відкриває форму «Новий товар»', async () => {
    wrap(<PurchaseFormSheet open onOpenChange={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '+ Новий' }))
    expect(await screen.findByRole('dialog', { name: 'Новий товар' })).toBeInTheDocument()
  })
})

describe('Історія: компактний фільтр за датою', () => {
  const rows = () => screen.queryAllByText(/^(Клей для пінопласту|Пінопласт 50 мм)$/)

  async function openHistory() {
    renderStock('/stock?tab=history')
    await screen.findAllByText('Клей для пінопласту')
  }

  function pickRange(from: string, to: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Фільтр за датою' }))
    const dialog = screen.getByRole('dialog', { name: 'Період' })
    for (const p of ['Сьогодні', 'Цей тиждень', 'Цей місяць', 'Минулий місяць']) {
      expect(within(dialog).getByRole('button', { name: p })).toBeInTheDocument()
    }
    fireEvent.change(within(dialog).getByLabelText('Від'), { target: { value: from } })
    fireEvent.change(within(dialog).getByLabelText('До'), { target: { value: to } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Показати' }))
  }

  it('без фільтра — усі рухи; період «Від–До» лишає лише рухи в межах (включно)', async () => {
    await openHistory()
    expect(rows()).toHaveLength(4)
    pickRange('2026-11-01', '2026-11-20')
    expect(rows()).toHaveLength(2)
    // вибраний період видно на кнопці
    expect(screen.getByRole('button', { name: /^Дата: 01\.11–20\.11/ })).toBeInTheDocument()
  })

  it('працює разом із пошуком і фільтром типу руху; «×» скидає лише дату', async () => {
    await openHistory()
    pickRange('2026-10-01', '2026-11-30')
    fireEvent.click(screen.getByRole('tab', { name: 'Надходження' }))
    expect(rows()).toHaveLength(2)
    fireEvent.change(screen.getByLabelText('Пошук руху'), { target: { value: 'клей' } })
    expect(rows()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Скинути фільтр за датою' }))
    expect(screen.getByRole('button', { name: 'Фільтр за датою' })).toBeInTheDocument()
    // пошук і «Надходження» лишились
    expect(rows()).toHaveLength(1)
    expect(screen.getByRole('tab', { name: 'Надходження' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('«Від» пізніше за «До» — підказка, «Показати» недоступна', async () => {
    await openHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Фільтр за датою' }))
    const dialog = screen.getByRole('dialog', { name: 'Період' })
    fireEvent.change(within(dialog).getByLabelText('Від'), { target: { value: '2026-11-20' } })
    fireEvent.change(within(dialog).getByLabelText('До'), { target: { value: '2026-11-01' } })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('пізніша')
    expect(within(dialog).getByRole('button', { name: 'Показати' })).toBeDisabled()
  })

  it('порожній результат за періодом — «Нічого не знайдено»', async () => {
    await openHistory()
    pickRange('2025-01-01', '2025-01-31')
    expect(rows()).toHaveLength(0)
    expect(screen.getByText('Нічого не знайдено')).toBeInTheDocument()
  })
})

describe('Картка товару', () => {
  function renderItem(id: string, query = '') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createMemoryRouter(
      [
        {
          element: <Outlet context={{ openQuickAction: vi.fn() }} />,
          children: [{ path: '/stock/items/:id', element: <ItemPage /> }],
        },
      ],
      { initialEntries: [`/stock/items/${id}${query}`] },
    )
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  }
  it('старий перерахунок — лише серед скасованих: рядок «Скасовано», картка без дій', async () => {
    const count = {
      ...move('c1', 'adjustment', '2026-12-06', 'Клей для пінопласту'),
      qty: 3,
      amount: 60,
      unit_cost: 20,
      reason: 'count',
      is_inflow: false,
      price_manual: false,
      cancelled_at: '2026-12-07T10:00:00Z',
      cancel_reason: 'Перерахунок прибрано з CRM',
    }
    const saved = DATA.v_stock_history
    DATA.v_stock_history = [count]
    try {
      renderItem('gl')
      // скасовані не показуються як активний рух — лише в нижньому блоці «Скасовані операції»
      fireEvent.click(await screen.findByRole('button', { name: 'Скасовані операції (1)' }))
      const row = (await screen.findByText(/^Перерахунок \(прибрано з CRM\)/)).closest('button')
      expect(row).toHaveTextContent('Скасовано')
      expect(row).toHaveTextContent(/−3 шт/)
      expect(row).toHaveTextContent(/60\sгрн/)
      fireEvent.click(row!)
      const sheet = await screen.findByRole('dialog', {
        name: /^Перерахунок \(прибрано з CRM\) · Клей для пінопласту/,
      })
      expect(sheet).toHaveTextContent('Скасовано 07.12.2026 · Перерахунок прибрано з CRM')
      expect(
        within(sheet).queryByRole('button', { name: /Змінити|Скасувати/ }),
      ).not.toBeInTheDocument()
    } finally {
      DATA.v_stock_history = saved ?? []
    }
  })

  it('«Змінити» — поруч із назвою, а не на іншому краї', async () => {
    renderItem('gl')
    const title = await screen.findByRole('heading', { name: 'Клей для пінопласту' })
    expect(title.parentElement).toContainElement(
      screen.getByRole('button', { name: 'Змінити товар' }),
    )
  })

  it('довідкові ціни — до десятих: остання закупівля 266,6667 → 266,7; продаж 12,50 → 12,5', async () => {
    const saved = DATA.items ?? []
    DATA.items = [
      {
        ...item('gl', 'Клей для пінопласту', 3, 800, null),
        last_purchase_price: 266.6667,
        default_sale_price: 12.5,
      },
    ]
    try {
      renderItem('gl')
      const buy = (await screen.findByText('Ціна останньої закупівлі')).parentElement!
      expect(buy).toHaveTextContent(/266,7\s*грн\/шт/)
      const sale = screen.getByText('Ціна продажу').parentElement!
      expect(sale).toHaveTextContent(/12,5\s*грн\/шт/)
      expect(document.body).not.toHaveTextContent(/266,6667|266,67|12,50/)
    } finally {
      DATA.items = saved
    }
  })

  it('пріоритети: ціна останньої закупівлі за одиницю → залишок → ціна продажу → вартість залишку', async () => {
    const saved = DATA.items ?? []
    DATA.items = [
      {
        ...item('gl', 'Клей для пінопласту', 3, 800, 2),
        group_name: 'Клеї',
        avg_cost: 266.6667,
        last_purchase_price: 300,
        default_sale_price: 360,
      },
    ]
    try {
      renderItem('gl')
      const buy = await screen.findByText('Ціна останньої закупівлі')
      expect(screen.getByText('Клеї')).toBeInTheDocument() // група — плашкою під назвою
      // 1. ціна закупівлі — фактична (300), не середня (266,67); графітова плитка, найбільший шрифт
      const tile = buy.parentElement!
      expect(tile).toHaveClass('bg-foreground')
      expect(tile).toHaveTextContent(/^Ціна останньої закупівлі300\s*грн\/шт$/)
      expect(within(tile).getByText('300')).toHaveClass('text-[28px]', 'font-bold')
      expect(screen.queryByText(/266,67/)).not.toBeInTheDocument()
      // 2. залишок — помітний, але менший і не чисто-чорний
      const qty = screen.getByText('3', { selector: 'span' })
      expect(qty).toHaveClass('text-[22px]', 'text-foreground/85')
      // 3. ціна продажу — оформлена так само, як залишок (відкритий блок, без рамки), але менша
      const stock = screen.getByText('Залишок').parentElement!
      const sale = screen.getByText('Ціна продажу').parentElement!
      expect(sale).not.toHaveClass('rounded-lg')
      expect(stock).not.toHaveClass('rounded-lg')
      expect(within(sale).getByText('360')).toHaveClass('text-[17px]', 'text-foreground/85')
      expect(sale).toHaveTextContent(/360\s*грн\/шт/)
      // 4. вартість залишку — найтихіше; назва й сума поруч, без «за собівартістю»
      const value = screen.getByText('Вартість залишку').parentElement!
      expect(value).toHaveClass('flex', 'border-t')
      expect(value).toHaveTextContent(/^Вартість залишку800\sгрн$/)
      expect(within(value).getByText(/800/)).toHaveClass('text-sm', 'text-muted-foreground')
      expect(screen.queryByText('за собівартістю')).not.toBeInTheDocument()
      expect(screen.queryByText(/Собівартість од/)).not.toBeInTheDocument()
      // мінімум і шкала не показуються; 3 > 2 — без попередження
      expect(screen.queryByText(/мінімум/)).not.toBeInTheDocument()
      expect(screen.queryByRole('meter')).not.toBeInTheDocument()
      expect(screen.queryByText('Потрібно поповнити')).not.toBeInTheDocument()
      // три основні дії; «В архів» — не великою кнопкою, а тихим посиланням
      for (const name of ['Закупівля', "На об'єкт", 'Продати']) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument()
      }
      expect(screen.queryByRole('button', { name: 'В архів' })).not.toBeInTheDocument()
    } finally {
      DATA.items = saved
    }
  })

  it('порожні значення — зрозумілий текст; нестача — вохристий залишок і плашка', async () => {
    renderItem('dub') // 0 шт, мінімум 10, без закупівель і ціни продажу
    expect(await screen.findByText('ще не було закупівель')).toBeInTheDocument()
    expect(screen.getByText('Ціна продажу').parentElement).toHaveTextContent('не задана')
    expect(screen.getByText('Потрібно поповнити')).toBeInTheDocument()
    expect(screen.getByText('0', { selector: 'span' })).toHaveClass('text-ochre-ink')
    expect(screen.queryByText(/мінімум/)).not.toBeInTheDocument()
    expect(screen.queryByText('—')).not.toBeInTheDocument()
  })

  it('рівно на мінімумі — «Потрібно поповнити»; без мінімуму — без попередження', async () => {
    const saved = DATA.items ?? []
    DATA.items = [
      { ...item('gl', 'Клей для пінопласту', 30, 8600, 30) },
      { ...item('nm', 'Сітка', 0, 0, null) },
    ]
    try {
      renderItem('gl')
      expect(await screen.findByText('Потрібно поповнити')).toBeInTheDocument()
    } finally {
      DATA.items = saved
    }
  })

  it('без мінімуму — попередження немає навіть при нулі', async () => {
    const saved = DATA.items ?? []
    DATA.items = [{ ...item('nm', 'Сітка', 0, 0, null) }]
    try {
      renderItem('nm')
      expect(await screen.findByText('Залишок')).toBeInTheDocument()
      expect(screen.queryByText('Потрібно поповнити')).not.toBeInTheDocument()
    } finally {
      DATA.items = saved
    }
  })

  /** Меню трьох крапок біля назви (Radix відкриває його з клавіатури). */
  async function openMenu() {
    const trigger = await screen.findByRole('button', { name: 'Інші дії з товаром' })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    return screen.findByRole('menu')
  }

  it('три основні дії; «Списати» й рідкісні — у меню трьох крапок', async () => {
    renderItem('gl')
    for (const name of ['Закупівля', "На об'єкт", 'Продати']) {
      expect(await screen.findByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: 'Списати' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Перенести в архів/ })).not.toBeInTheDocument()
    const menu = await openMenu()
    expect(within(menu).getByRole('menuitem', { name: 'Списати' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: /Перенести в архів/ })).toBeInTheDocument()
    // у товару є історія — видалити не можна
    expect(within(menu).queryByRole('menuitem', { name: /Видалити товар/ })).not.toBeInTheDocument()
  })

  it('архів із залишком недоступний: пояснення з кількістю й перехід до списання', async () => {
    renderItem('gl') // 62 шт
    const menu = await openMenu()
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Перенести в архів/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Поки не можна перенести в архів' })
    expect(dialog).toHaveTextContent(/на складі ще 62 шт/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Списати' }))
    expect(await screen.findByRole('dialog', { name: 'Списати зі складу' })).toBeInTheDocument()
  })

  it('«Списати» в меню відкриває форму списання; при нульовому залишку — недоступна', async () => {
    renderItem('gl')
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Списати' }))
    expect(await screen.findByRole('dialog', { name: 'Списати зі складу' })).toBeInTheDocument()
    cleanup()
    renderItem('dub') // 0 шт
    expect(within(await openMenu()).getByRole('menuitem', { name: 'Списати' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('архів нульового залишку — лише після підтвердження', async () => {
    renderItem('dub') // 0 шт
    const menu = await openMenu()
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Перенести в архів/ }))
    const dialog = await screen.findByRole('dialog', { name: /в архів\?$/ })
    expect(within(dialog).getByText(/відновити з архіву можна/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ні' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('товар без жодної історії: «Видалити товар» з попередженням про незворотність', async () => {
    const saved = DATA.v_stock_history ?? []
    DATA.v_stock_history = []
    try {
      renderItem('dub')
      await screen.findByText('Руху ще немає.')
      const menu = await openMenu()
      fireEvent.click(await within(menu).findByRole('menuitem', { name: /Видалити товар/ }))
      const dialog = await screen.findByRole('dialog', { name: /Видалити «.*» назавжди\?/ })
      expect(dialog).toHaveTextContent(/без можливості відновлення/)
      expect(within(dialog).getByRole('button', { name: 'Видалити назавжди' })).toBeInTheDocument()
    } finally {
      DATA.v_stock_history = saved
    }
  })

  it('архівний товар: «Відновити з архіву», без «Списати»', async () => {
    const saved = DATA.items ?? []
    DATA.items = [{ ...item('gl', 'Клей', 0, 0, null), archived_at: '2026-12-01T10:00:00Z' }]
    try {
      renderItem('gl')
      const menu = await openMenu()
      expect(within(menu).getByRole('menuitem', { name: /Відновити з архіву/ })).toBeInTheDocument()
      expect(within(menu).queryByRole('menuitem', { name: /Списати/ })).not.toBeInTheDocument()
    } finally {
      DATA.items = saved
    }
  })
})

describe('Картка товару: історія — по 10 записів', () => {
  // 25 рухів, від нових до старих: 13 «Буча», 12 «Ірпінь»
  const MANY = Array.from({ length: 25 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    const day = String(28 - i).padStart(2, '0')
    return move(`m${n}`, 'usage', `2026-11-${day}`, 'Клей', `${i % 2 ? 'Ірпінь' : 'Буча'} ${n}`)
  })
  const titles = () => screen.queryAllByText(/^(Буча|Ірпінь) \d\d$/).map((e) => e.textContent)
  const expected = (filter: (t: string) => boolean, n: number) =>
    MANY.map((m) => m.object_address as string)
      .filter(filter)
      .slice(0, n)

  function renderMany() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createMemoryRouter(
      [
        {
          element: <Outlet context={{ openQuickAction: vi.fn() }} />,
          children: [{ path: '/stock/items/:id', element: <ItemPage /> }],
        },
      ],
      { initialEntries: ['/stock/items/gl'] },
    )
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  }

  async function withMany(test: () => Promise<void>) {
    const saved = DATA.v_stock_history ?? []
    DATA.v_stock_history = MANY
    try {
      renderMany()
      await screen.findByText('Буча 01')
      await test()
    } finally {
      DATA.v_stock_history = saved
    }
  }
  const more = () => screen.queryByRole('button', { name: 'Показати ще' })

  it('спершу 10 найновіших; «Показати ще» додає по 10, попередні лишаються; у кінці кнопки немає', () =>
    withMany(async () => {
      expect(titles()).toEqual(expected(() => true, 10))
      expect(screen.getByText('Показано 10 з 25')).toBeInTheDocument()
      fireEvent.click(more()!)
      expect(titles()).toEqual(expected(() => true, 20))
      fireEvent.click(more()!)
      expect(titles()).toEqual(expected(() => true, 25)) // без дублікатів і пропусків
      expect(new Set(titles()).size).toBe(25)
      expect(more()).not.toBeInTheDocument()
    }))

  it('пошук разом із порціями; зміна пошуку — знову перші 10', () =>
    withMany(async () => {
      fireEvent.click(more()!) // 20
      // пошук компактний: спершу іконка, потім невелике поле в рядку заголовка
      expect(screen.queryByLabelText('Пошук в історії товару')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Пошук в історії' }))
      fireEvent.change(screen.getByLabelText('Пошук в історії товару'), {
        target: { value: 'буча' },
      })
      const bucha = (t: string) => t.startsWith('Буча')
      expect(titles()).toEqual(expected(bucha, 10))
      expect(screen.getByText('Показано 10 з 13')).toBeInTheDocument()
      fireEvent.click(more()!)
      expect(titles()).toEqual(expected(bucha, 13))
      expect(more()).not.toBeInTheDocument()
    }))

  it('фільтр дат разом із порціями; зміна періоду — знову перші 10', () =>
    withMany(async () => {
      fireEvent.click(more()!)
      fireEvent.click(screen.getByRole('button', { name: 'Фільтр за датою' }))
      const dialog = screen.getByRole('dialog', { name: 'Період' })
      fireEvent.change(within(dialog).getByLabelText('Від'), { target: { value: '2026-11-04' } })
      fireEvent.change(within(dialog).getByLabelText('До'), { target: { value: '2026-11-25' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Показати' }))
      // 25…04 листопада = рухи 04–25 (22 записи)
      const inPeriod = MANY.filter((m) => m.date >= '2026-11-04' && m.date <= '2026-11-25').map(
        (m) => m.object_address as string,
      )
      expect(titles()).toEqual(inPeriod.slice(0, 10))
      expect(screen.getByText(`Показано 10 з ${inPeriod.length}`)).toBeInTheDocument()
    }))

  it('скасовані — не серед активних, а в згорнутому блоці внизу; картка без дій', async () => {
    const saved = DATA.v_stock_history ?? []
    const gone = {
      ...move('x01', 'usage', '2026-11-29', 'Клей', 'Гостомель 99'),
      cancelled_at: '2026-11-30T10:00:00Z',
      cancel_reason: 'помилка',
    }
    // скасований — найновіший за датою, але серед активних його немає
    DATA.v_stock_history = [gone, ...MANY]
    try {
      renderMany()
      await screen.findByText('Буча 01')
      expect(titles()).toEqual(expected(() => true, 10))
      expect(screen.getByText('Показано 10 з 25')).toBeInTheDocument()
      expect(screen.queryByText('Гостомель 99')).not.toBeInTheDocument()
      const toggle = screen.getByRole('button', { name: 'Скасовані операції (1)' })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('button', { name: /Показати скасовані/ })).not.toBeInTheDocument()
      fireEvent.click(toggle)
      const row = screen.getByText('Гостомель 99').closest('button')!
      expect(row).toHaveTextContent('Скасовано')
      fireEvent.click(row)
      const sheet = await screen.findByRole('dialog', { name: /^Використано на об'єкті · Клей/ })
      expect(
        within(sheet).queryByRole('button', { name: /Змінити|Скасувати/ }),
      ).not.toBeInTheDocument()
    } finally {
      DATA.v_stock_history = saved
    }
  })
})

describe('«Поповнити»: назва й залишок ліворуч, «докупити» праворуч', () => {
  it('«є 90 з мінімуму 150 шт» і найпомітніше «+60 шт»; нуль — «немає на складі»', async () => {
    renderStock()
    fireEvent.click(await screen.findByRole('button', { name: /Потрібно поповнити/ }))
    const buy = (await screen.findAllByText('+60'))[0]!
    expect(buy.parentElement).toHaveTextContent(/^\+60\s*шт$/)
    expect(buy.parentElement).toHaveClass('text-ochre-ink')
    expect(screen.getAllByText(/з мінімуму/)[0]).toHaveTextContent(/^є 90 з мінімуму 150 шт$/)
    expect(screen.getAllByText('немає на складі').length).toBeGreaterThan(0)
  })

  it('мінімум 10: 12 — у нормі; рівно 10 — «Поповнити» й «на мінімумі» (без «+0»); 9 — «+1»', async () => {
    const saved = DATA.items ?? []
    DATA.items = [
      item('above', 'Вище мінімуму', 12, 1200, 10),
      item('at', 'Рівно мінімум', 10, 1000, 10),
      item('below', 'Нижче мінімуму', 9, 900, 10),
    ]
    try {
      renderStock()
      // лічильник: 2 товари (рівно й нижче), товар вище мінімуму — ні
      const row = await screen.findByRole('button', { name: /Потрібно поповнити/ })
      expect(row).toHaveAccessibleName('Потрібно поповнити: 2 товари. Показати')
      fireEvent.click(row)
      expect(screen.getAllByText('Рівно мінімум').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Нижче мінімуму').length).toBeGreaterThan(0)
      expect(screen.queryByText('Вище мінімуму')).not.toBeInTheDocument()
      expect(screen.getAllByText('на мінімумі').length).toBeGreaterThan(0)
      expect(screen.getAllByText('+1').length).toBeGreaterThan(0)
      expect(screen.queryByText('+0')).not.toBeInTheDocument()
    } finally {
      DATA.items = saved
    }
  })
})
