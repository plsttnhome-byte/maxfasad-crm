import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageHeader } from '@/components/shared/page'
import { useBack } from '@/lib/back'
import { FinancePage } from './finance/finance-page'
import { HomePage } from './home/home-page'

/** Рядок v_operations (гривні, як у базі). */
let n = 0
function row(kind: string, date: string, over: Record<string, unknown> = {}) {
  n += 1
  return {
    kind,
    id: `op-${n}`,
    date,
    happened_at: `${date}T10:00:00.${String(n).padStart(6, '0')}+00:00`,
    cancelled_at: null,
    cancel_reason: '',
    object_id: null,
    object_address: null,
    party_name: null,
    category_id: null,
    category_name: null,
    category_key: null,
    item_id: null,
    item_name: null,
    qty: null,
    title: '',
    comment: '',
    money_in: 0,
    money_out: 0,
    stock_in: 0,
    stock_out_objects: 0,
    stock_out_sales: 0,
    profit: 0,
    revenue: 0,
    source_table: null,
    source_id: null,
    old_value: null,
    new_value: null,
    ...over,
  }
}
const C = { object_id: 'C', object_address: 'вул. Сонячна 5' }
const plaster = { item_id: 'pl', item_name: 'Штукатурка' }

/** Сценарій Н після всіх змін (жовтень — листопад 2026). */
const OPS = [
  row('purchase', '2026-10-01', { ...plaster, qty: 3, money_out: 1650, stock_in: 1650 }),
  row('payment', '2026-10-05', { ...C, party_name: 'Петро', money_in: 70000 }),
  row('expense', '2026-10-10', {
    ...C,
    category_id: 'rent',
    category_name: 'Оренда',
    category_key: 'rent',
    money_out: 800,
  }),
  row('expense', '2026-10-10', {
    ...C,
    category_id: 'rent',
    category_name: 'Оренда',
    category_key: 'rent',
    money_out: 800,
    cancelled_at: '2026-11-05T09:00:00Z',
    cancel_reason: 'дубль',
  }),
  row('expense', '2026-10-12', {
    ...C,
    category_id: 'tr',
    category_name: 'Транспорт / паливо',
    category_key: 'tr',
    money_out: 1200,
  }),
  row('usage', '2026-10-12', { ...C, ...plaster, qty: 2, stock_out_objects: 1100 }),
  row('completion', '2026-10-15', { ...C, party_name: 'Петро', profit: 95250, revenue: 100000 }),
  row('payment', '2026-11-03', { ...C, party_name: 'Петро', money_in: 30000 }),
  row('correction', '2026-11-05', {
    ...C,
    category_name: 'Транспорт / паливо',
    profit: 300,
    old_value: 1500,
    new_value: 1200,
    source_table: 'expenses',
  }),
  row('correction', '2026-11-05', {
    ...C,
    category_name: 'Оренда',
    profit: 800,
    old_value: 800,
    new_value: null,
    source_table: 'expenses',
  }),
  row('correction', '2026-11-06', {
    ...C,
    ...plaster,
    title: 'recost',
    profit: 550,
    old_value: 1650,
    new_value: 1100,
    source_table: 'usages',
  }),
  row('purchase', '2026-11-10', { ...plaster, qty: 20, money_out: 11000, stock_in: 11000 }),
  row('sale', '2026-11-12', {
    item_name: 'Штукатурка × 5',
    money_in: 3750,
    stock_out_sales: 2750,
    profit: 1000,
    revenue: 3750,
  }),
  row('usage', '2026-11-14', {
    object_id: 'D',
    object_address: 'Д',
    ...plaster,
    qty: 3,
    stock_out_objects: 1650,
  }),
  row('expense', '2026-11-20', {
    category_id: 'ads',
    category_name: 'Реклама',
    category_key: 'ads',
    money_out: 2000,
    profit: -2000,
  }),
]

const DATA: Record<string, unknown> = {
  v_operations: OPS,
  items: [
    {
      id: 'pl',
      name: 'Штукатурка',
      group_name: '',
      unit: { name: 'мішок' },
      stock_qty: 13,
      stock_value: 7150,
      min_stock: 20,
      archived_at: null,
    },
  ],
  v_object_summary: [
    {
      id: 'C',
      address: 'вул. Сонячна 5',
      client_name: 'Петро',
      price: 100000,
      total_price: 100000,
      paid: 90000,
      left_to_pay: 10000,
      expected_profit: null,
      archived_at: null,
      completed_at: '2026-10-15T10:00:00Z',
    },
    {
      id: 'A',
      address: 'вул. Нова 1',
      client_name: 'Ірина',
      status_name: 'В роботі',
      price: 50000,
      total_price: 50000,
      paid: 20000,
      left_to_pay: 30000,
      expected_profit: 41000,
      archived_at: null,
      completed_at: null,
    },
  ],
  objects: [
    // завершений C: зафіксовані підсумки (ціна 100 000 − матеріали 2 750 − витрати 2 000 = 95 250)
    {
      id: 'C',
      address: 'вул. Сонячна 5',
      final_price: 100000,
      final_materials_cost: 2750,
      final_expenses_cost: 2000,
      final_profit: 95250,
    },
    {
      id: 'A',
      address: 'вул. Нова 1',
      estimate_approved_at: '2026-11-01T10:00:00+00:00',
      estimate_changed_at: '2026-11-02T10:00:00+00:00',
    },
  ],
  clients: [],
  expense_categories: [],
}

function table(name: string) {
  const chain: Record<string, unknown> = {}
  for (const m of [
    'select',
    'order',
    'eq',
    'gte',
    'lte',
    'in',
    'is',
    'not',
    'limit',
    'single',
    'range',
  ]) {
    chain[m] = () => chain
  }
  chain.then = (resolve: (x: unknown) => void) => {
    const data = DATA[name] ?? []
    resolve({ data, error: null, count: Array.isArray(data) ? data.length : null })
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name) }),
}))

const quick = vi.fn()
let blobs: Blob[] = []
beforeEach(() => {
  quick.mockReset()
  blobs = []
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
  URL.createObjectURL = vi.fn((b: Blob) => {
    blobs.push(b)
    return 'blob:test'
  }) as typeof URL.createObjectURL
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.useRealTimers())

function wrap(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/finance" element={<FinancePage />} />
          <Route element={<OutletWithContext />}>
            <Route path="/" element={<HomePage />} />
          </Route>
          <Route path="/objects/:id" element={<ObjectBackProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Шапка картки об'єкта з посиланням «назад» — так само, як у `ObjectPage`. */
function ObjectBackProbe() {
  const back = useBack({ to: '/objects', label: "Об'єкти" })
  return <PageHeader title="Об'єкт" back={back} />
}

function OutletWithContext() {
  return <Outlet context={{ openQuickAction: quick }} />
}

const money = (s: string) => new RegExp(`^${s.replace(/ /g, '\\s')} грн$`)

describe('Фінанси → Огляд (сценарій Н, листопад)', () => {
  it('прибуток: сума, маржа, що принесло і що зменшило — окремо', async () => {
    wrap('/finance?m=2026-11')
    const profit = await screen.findByRole('region', { name: 'Прибуток бізнесу' })
    expect(within(profit).getAllByText(money('650')).length).toBe(2) // велика сума і «= Прибуток бізнесу»
    expect(within(profit).getByText('маржа 17,3 %')).toBeInTheDocument()
    expect(within(profit).getByText('Що принесло прибуток')).toBeInTheDocument()
    expect(within(profit).getByText('Що зменшило прибуток')).toBeInTheDocument()
    // у листопаді нічого не завершено: роботи 0 і пояснення
    expect(
      within(profit).getByText(/рахується після завершення · у періоді не завершено/),
    ).toBeInTheDocument()
    expect(within(profit).getByText(money('\\+1 000'))).toBeInTheDocument() // продажі
    expect(within(profit).getByText(money('\\+1 650'))).toBeInTheDocument() // виправлення
    expect(within(profit).getByText(money('−2 000'))).toBeInTheDocument() // загальні витрати
    // погоджений вигляд: заголовок за місяць, проміжний підсумок, пояснення в рядках
    expect(
      within(profit).getByRole('heading', { name: 'Прибуток за листопад' }),
    ).toBeInTheDocument()
    expect(within(profit).getByText('Заробив на роботах і продажах')).toBeInTheDocument()
    expect(within(profit).getByText(money('\\+2 650'))).toBeInTheDocument() // 0 + 1 000 + 1 650
    expect(
      within(profit).getByText('отримали 3 750 грн, собівартість 2 750 грн'),
    ).toBeInTheDocument()
    expect(within(profit).getByText(/ті самі витрати, що у «Витрачено»/)).toBeInTheDocument()
    // списань немає — рядка немає; «Різниці» немає ніде
    expect(within(profit).queryByText('Втрати складу (списання)')).not.toBeInTheDocument()
    expect(screen.queryByText(/Різниця/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/враховують пізніші зміни й скасування/).length).toBeGreaterThan(0)
  })

  it('гроші: надійшло і витрачено, групи; склад за собівартістю', async () => {
    wrap('/finance?m=2026-11')
    const money_ = await screen.findByRole('region', { name: 'Гроші' })
    // плитки: сума й дрібніше «грн» — окремими частинами одного рядка
    expect(within(money_).getAllByRole('button', { name: /^Надійшло/ })[0]).toHaveTextContent(
      /33\s750 грн$/,
    )
    expect(within(money_).getAllByRole('button', { name: /^Витрачено/ })[0]).toHaveTextContent(
      /13\s000 грн$/,
    )
    expect(within(money_).getByText("Оплати за об'єкти")).toBeInTheDocument()
    expect(within(money_).getByRole('heading', { name: 'Гроші за листопад' })).toBeInTheDocument()
    // «= За місяць»: 33 750 − 13 000
    expect(within(money_).getByText('За місяць')).toBeInTheDocument()
    expect(within(money_).getByText(money('\\+20 750'))).toBeInTheDocument()
    // «Куди пішли» — три групи: матеріали на склад, витрати на об'єкти, загальні
    expect(within(money_).getByText('Матеріали на склад')).toBeInTheDocument()
    expect(within(money_).getByText('Загальні витрати')).toBeInTheDocument()
    expect(within(money_).queryByText('Закупівлі матеріалів')).not.toBeInTheDocument()
    const stock = screen.getByRole('region', { name: 'Склад' })
    // склад: 550 + 11 000 − 1 650 − 2 750 − 0 = 7 150 (продано — собівартість 2 750, не виручка 3 750)
    expect(within(stock).getByText(money('7 150'))).toBeInTheDocument()
    expect(within(stock).getByText(money('550'))).toBeInTheDocument()
    expect(within(stock).getByText(money('\\+11 000'))).toBeInTheDocument()
    expect(within(stock).getByText(money('−1 650'))).toBeInTheDocument()
    expect(within(stock).getByText(money('−2 750'))).toBeInTheDocument()
    expect(within(stock).queryByText(money('−3 750'))).not.toBeInTheDocument()
    expect(within(stock).getByText(/на сьогодні|на 30\.11\.2026/)).toBeInTheDocument()
  })

  it('надійшло → групи → операції групи, з кроком назад', async () => {
    wrap('/finance?m=2026-11')
    const money_ = await screen.findByRole('region', { name: 'Гроші' })
    fireEvent.click(within(money_).getAllByRole('button', { name: /Надійшло/ })[0]!)
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText('Разом · 2 групи')).toBeInTheDocument()
    // частки груп у % тут лишаються (прибрано лише у «Виправленнях», З-3)
    expect(within(panel).getByRole('button', { name: /Оплати за об'єкти/ })).toHaveTextContent(
      /1 запис · \d+,\d\s%/,
    )
    fireEvent.click(within(panel).getByRole('button', { name: /Оплати за об'єкти/ }))
    expect(await within(panel).findByText('Разом · 1 запис')).toBeInTheDocument()
    expect(within(panel).getAllByText(money('30 000')).length).toBeGreaterThanOrEqual(1)
    // назад — знову групи
    fireEvent.click(within(panel).getByRole('button', { name: /Надійшло грошей/ }))
    expect(await within(panel).findByText('Разом · 2 групи')).toBeInTheDocument()
  })

  it('категорія витрат відкриває лише свої записи: сума в шапці = сумі рядків', async () => {
    wrap('/finance?m=2026-11')
    const money_ = await screen.findByRole('region', { name: 'Гроші' })
    const general = within(money_).getByRole('button', { name: /Загальні витрати/ })
    expect(general).toHaveTextContent(/реклама; ті самі, що в «Прибутку»/)
    fireEvent.click(general)
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText('Разом · 1 запис')).toBeInTheDocument()
    expect(within(panel).getAllByText(money('2 000')).length).toBeGreaterThanOrEqual(2)
    expect(within(panel).getByText(/20\.11\.2026 · загальна, без об'єкта/)).toBeInTheDocument()
  })

  it("«Роботи на об'єктах» — список завершених об'єктів: ціна → матеріали → витрати → прибуток", async () => {
    wrap('/finance?m=2026-10')
    const profit = await screen.findByRole('region', { name: 'Прибуток бізнесу' })
    // підпис: ціна − матеріали − витрати на об'єкт · маржа
    expect(
      await within(profit).findByText(
        /^вул. Сонячна 5: 100.000 − матеріали 2.750 − витрати на об'єкт 2.000 · маржа 95,3 %$/,
      ),
    ).toBeInTheDocument()
    fireEvent.click(within(profit).getByRole('button', { name: /Закінчені об'єкти/ }))
    const panel = await screen.findByRole('dialog', { name: "Закінчені об'єкти" })
    expect(await within(panel).findByText('вул. Сонячна 5')).toBeInTheDocument()
    expect(within(panel).getAllByText(money('\\+95 250')).length).toBeGreaterThanOrEqual(1)
    expect(within(panel).getByText('маржа 95,3 %')).toBeInTheDocument()
    expect(await within(panel).findByText(/−2.750 грн/)).toBeInTheDocument()
    expect(within(panel).getByText(/−2.000 грн/)).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: /вул\. Сонячна 5/ })).toHaveAttribute(
      'href',
      '/objects/C',
    )
    // З-2: у картці об'єкта посилання «Фінанси» має адресу фінансів з тим самим періодом
    fireEvent.click(within(panel).getByRole('link', { name: /вул\. Сонячна 5/ }))
    const back = await screen.findByRole('link', { name: 'Фінанси' })
    expect(back).toHaveAttribute('href', '/finance?m=2026-10')
    // Ctrl-клік — не перехоплюється (браузер відкриває адресу в новій вкладці)
    expect(fireEvent.click(back, { ctrlKey: true })).toBe(true)
    expect(screen.getByRole('heading', { name: "Об'єкт" })).toBeInTheDocument()
    // звичайне натискання — назад у «Фінанси» за жовтень, і список «Закінчені об'єкти» знову
    // відкритий (З-2 а), з тим самим об'єктом
    fireEvent.click(back)
    const again = await screen.findByRole('dialog', { name: "Закінчені об'єкти" })
    expect(await within(again).findByRole('link', { name: /вул\. Сонячна 5/ })).toBeInTheDocument()
    // закрили список — під ним «Фінанси» за жовтень
    fireEvent.keyDown(again, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /Період: Жовтень 2026/ })).toBeInTheDocument()
  })

  it("З-2 а: з деталізації «Виправлення» в об'єкт і назад — та сама деталізація відкрита", async () => {
    wrap('/finance?m=2026-11')
    const profit = await screen.findByRole('region', { name: 'Прибуток бізнесу' })
    fireEvent.click(within(profit).getByRole('button', { name: /Виправлення завершених/ }))
    const panel = await screen.findByRole('dialog', { name: /Виправлення завершених/ })
    const rows = within(panel)
      .getAllByRole('button')
      .filter((b) => b.hasAttribute('data-focus'))
    expect(rows.length).toBeGreaterThan(0)
    fireEvent.click(rows[0]!)
    fireEvent.click(await screen.findByRole('link', { name: 'Фінанси' }))
    expect(
      await screen.findByRole('dialog', { name: /Виправлення завершених/ }),
    ).toBeInTheDocument()
  })

  it('звіт у CSV: BOM, «;», підсумки, списання, без «Різниці»', async () => {
    wrap('/finance?m=2026-11')
    fireEvent.click(await screen.findByRole('button', { name: /Звіт у CSV/ }))
    expect(blobs).toHaveLength(1)
    const text = await blobs[0]!.text()
    // BOM: Blob.text() його відкидає, тому перевіряємо перші байти
    expect([...new Uint8Array(await blobs[0]!.arrayBuffer()).slice(0, 3)]).toEqual([
      0xef, 0xbb, 0xbf,
    ])
    // без колонки порівняння з іншим періодом
    expect(text).toContain('Прибуток бізнесу;650,00\r\n')
    expect(text).toContain('Надійшло грошей;33750,00\r\n')
    expect(text).not.toContain('Порівняння')
    expect(text).toContain('На кінець;7150,00')
    expect(text).toContain('Списання зі складу;0,00')
    expect(text).not.toContain('Втрати складу')
    expect(text).not.toContain('Різниця')
    // як у картках: «За місяць», три групи витрат з категоріями, «Заробив на роботах і продажах»
    expect(text).toContain('За місяць (надійшло − витрачено);20750,00\r\n')
    expect(text).toContain(
      'Куди пішли гроші;Сума;Категорія;Сума категорії\r\n' +
        'Матеріали на склад;11000,00\r\n' +
        'Загальні витрати;2000,00\r\n' +
        ';;Реклама;2000,00\r\n' +
        'Разом витрачено;13000,00\r\n',
    )
    expect(text).toContain('Заробив на роботах і продажах;2650,00\r\n')
    expect(text).not.toContain('Роботи на об')
  })

  it("звіт у CSV: закінчені об'єкти — ціна, матеріали, витрати на об'єкт, прибуток", async () => {
    wrap('/finance?m=2026-10')
    const profit = await screen.findByRole('region', { name: 'Прибуток бізнесу' })
    await within(profit).findByText(/− матеріали 2.750/) // розклад завантажено
    fireEvent.click(screen.getByRole('button', { name: /Звіт у CSV/ }))
    const text = await blobs.at(-1)!.text()
    expect(text).toContain(
      "Закінчені об'єкти;Ціна;Матеріали;Витрати на об'єкт;Прибуток;Маржа;Заробіток на матеріалах (уже в прибутку)\r\n" +
        'вул. Сонячна 5;100000,00;2750,00;2000,00;95250,00;95,3', // далі — «%» з нерозривним пробілом
    )
  })
})

describe('Фінанси → період', () => {
  it('порівняння з іншими періодами немає: ні речень, ні плашок, ні «даних немає»', async () => {
    for (const path of [
      '/finance?m=2026-11',
      '/finance?m=2026-10',
      '/finance?from=2026-01-01&to=2026-12-31',
      '/finance?from=2026-11-10&to=2026-11-20',
    ]) {
      cleanup()
      wrap(path)
      await screen.findByRole('region', { name: 'Прибуток бізнесу' })
      expect(screen.queryByText(/ніж у|ніж за/)).not.toBeInTheDocument()
      expect(screen.queryByText(/даних немає/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Порівняння/)).not.toBeInTheDocument()
    }
  })

  it('сітка місяців: березень одним натиском; майбутні місяці недоступні', async () => {
    wrap('/finance?m=2026-11')
    fireEvent.click(await screen.findByRole('button', { name: /Період: Листопад 2026/ }))
    expect(await screen.findByRole('button', { name: 'Гру 2026' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Бер 2026' }))
    expect(await screen.findByRole('button', { name: /Період: Березень 2026/ })).toBeInTheDocument()
  })

  it('рік: «2026 рік»', async () => {
    wrap('/finance?from=2026-01-01&to=2026-12-31')
    expect(await screen.findByRole('button', { name: /Період: 2026 рік/ })).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Прибуток бізнесу' })).toBeInTheDocument()
  })

  it('перемикач років: від 2026 до поточного року за Києвом; до 2026 — нічого', async () => {
    wrap('/finance?from=2026-01-01&to=2026-12-31')
    fireEvent.click(await screen.findByRole('button', { name: /Період: 2026 рік/ }))
    fireEvent.click(await screen.findByRole('tab', { name: 'Рік' }))
    const years = () =>
      screen
        .getAllByRole('button')
        .map((b) => b.textContent)
        .filter((t) => /^20[0-9]{2}$/.test(t ?? ''))
    expect(years()).toEqual(['2026'])
    // ‹ від 2026 року й від січня 2026 — нікуди
    expect(screen.getByRole('button', { name: 'Попередній рік' })).toBeDisabled()
    cleanup()
    wrap('/finance?m=2026-01')
    expect(await screen.findByRole('button', { name: 'Попередній місяць' })).toBeDisabled()
  })

  it('новий рік за Києвом: 2027 з’являється сам (31.12.2026 22:30 UTC = 01.01.2027 у Києві)', async () => {
    vi.setSystemTime(new Date('2026-12-31T22:30:00Z'))
    wrap('/finance')
    fireEvent.click(await screen.findByRole('button', { name: /Період: Січень 2027/ }))
    fireEvent.click(await screen.findByRole('tab', { name: 'Рік' }))
    const years = screen
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((t) => /^20[0-9]{2}$/.test(t ?? ''))
    expect(years).toEqual(['2027', '2026'])
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'))
  })

  it('довільний період: назва з датами', async () => {
    wrap('/finance?from=2026-11-10&to=2026-11-20')
    expect(await screen.findByText('10.11.2026 – 20.11.2026')).toBeInTheDocument()
  })

  it('динаміка: вибір місяця показує його суми й відкриває його', async () => {
    wrap('/finance?m=2026-11')
    const dyn = await screen.findByRole('region', { name: 'Динаміка' })
    fireEvent.click(within(dyn).getByRole('button', { name: 'Вибрати місяць 2026-10' }))
    expect(within(dyn).getByText('Жовтень 2026')).toBeInTheDocument()
    expect(within(dyn).getByText(money('70 000'))).toBeInTheDocument()
    fireEvent.click(within(dyn).getByRole('button', { name: 'Відкрити місяць' }))
    expect(await screen.findByRole('button', { name: /Період: Жовтень 2026/ })).toBeInTheDocument()
  })

  it('динаміка: для вибраного місяця — увесь його рік, місяць виділено', async () => {
    wrap('/finance?m=2026-03')
    const dyn = await screen.findByRole('region', { name: 'Динаміка' })
    expect(within(dyn).getByRole('button', { name: 'Вибрати місяць 2026-01' })).toBeInTheDocument()
    expect(within(dyn).getByRole('button', { name: 'Вибрати місяць 2026-12' })).toBeInTheDocument()
    expect(
      within(dyn).queryByRole('button', { name: 'Вибрати місяць 2025-04' }),
    ).not.toBeInTheDocument()
    expect(within(dyn).getByText('Березень 2026')).toBeInTheDocument()
  })

  it('вибраний період пам’ятається: «Фінанси» без періоду в адресі відкривають останній вибраний', async () => {
    const first = wrap('/finance?m=2026-03')
    expect(await screen.findByRole('button', { name: /Період: Березень 2026/ })).toBeInTheDocument()
    first.unmount()
    const second = wrap('/finance')
    expect(await screen.findByRole('button', { name: /Період: Березень 2026/ })).toBeInTheDocument()
    second.unmount()
    // рік — так само
    wrap('/finance?from=2026-01-01&to=2026-12-31').unmount()
    wrap('/finance')
    expect(await screen.findByRole('button', { name: /Період: 2026 рік/ })).toBeInTheDocument()
  })

  it('пам’ять періоду діє лише в день вибору; без неї — поточний місяць', async () => {
    sessionStorage.setItem(
      'maxfasad.finance.period',
      JSON.stringify({ from: '2026-03-01', to: '2026-03-31', day: '2026-11-27' }),
    )
    wrap('/finance')
    expect(await screen.findByRole('button', { name: /Період: Листопад 2026/ })).toBeInTheDocument()
  })
})

describe('Фінанси → Операції', () => {
  it('фільтри, «без руху грошей», скасовані, CSV поточного списку', async () => {
    wrap('/finance?tab=operations&m=2026-10')
    expect(await screen.findByText('Операцій: 6')).toBeInTheDocument()
    // реальна одиниця товару замість «од.»: закупівля й використання
    expect(await screen.findByText(/01.10.2026 · 3 мішок/)).toBeInTheDocument()
    expect(screen.getByText(/12.10.2026 · 2 мішок → вул. Сонячна 5/)).toBeInTheDocument()
    expect(screen.queryByText(/ од./)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Напрям'), { target: { value: 'none' } })
    expect(await screen.findByText('Операцій: 2')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Напрям'), { target: { value: 'all' } })
    // скасовані — окремий згорнутий блок унизу; активний список і лічильник не змінюються
    expect(screen.queryByText('Скасовано')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Скасовані операції (1)' }))
    expect(await screen.findByText('Скасовано')).toBeInTheDocument()
    expect(screen.getByText('Операцій: 6')).toBeInTheDocument()
    // пошук — і серед активних, і серед скасованих
    fireEvent.change(screen.getByLabelText('Пошук операцій'), { target: { value: 'оренда' } })
    expect(await screen.findByText('Операцій: 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Скасовані операції (1)' })).toBeInTheDocument()
    // CSV поточного списку: блок скасованих розгорнуто — скасована оренда теж у файлі
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
    const text = await blobs[0]!.text()
    expect(text.split('\r\n').filter(Boolean)).toHaveLength(3) // заголовок + 2 рядки
    expect(text).toContain(';так;дубль')
  })
})

describe('Головна', () => {
  const txt = (re: RegExp) =>
    screen.getByText(
      (_, el) => el?.tagName === 'SPAN' && re.test((el.textContent ?? '').replace(/[  ]/g, ' ')),
    )

  it('листопад за замовчуванням: показники й порівняння з жовтнем словами', async () => {
    wrap('/')
    expect(await screen.findByText('Фінанси за листопад')).toBeInTheDocument()
    expect(screen.getByText('Листопад 2026')).toBeInTheDocument()
    // прибуток 650 проти 95 250 у жовтні; надійшло 33 750 проти 70 000; витрачено 13 000 проти 3 650
    expect(txt(/^На 94 600 грн менше, ніж у жовтні$/)).toBeInTheDocument()
    expect(txt(/^На 36 250 грн менше, ніж у жовтні$/)).toBeInTheDocument()
    expect(txt(/^На 9 350 грн більше, ніж у жовтні$/)).toHaveClass('text-negative') // витрат більше — погано
    expect(txt(/^У жовтні — 95,3 %$/)).toBeInTheDocument()
    expect(screen.queryByText(/до минулого/)).not.toBeInTheDocument()
    // ті самі суми, що й у «Фінансах» за листопад
    expect(screen.getByText(/^650\sгрн$/)).toBeInTheDocument()
    expect(screen.getByText(/^33\s750\sгрн$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Детальніше/ })).toHaveAttribute(
      'href',
      '/finance?m=2026-11',
    )
  })

  it('перемикання на жовтень: немає даних за вересень — різницю не вигадуємо', async () => {
    wrap('/')
    expect(screen.getByRole('button', { name: /Наступний місяць/ })).toBeDisabled()
    fireEvent.click(await screen.findByRole('button', { name: /Попередній місяць/ }))
    expect(await screen.findByText('Фінанси за жовтень')).toBeInTheDocument()
    expect(screen.getAllByText('За вересень даних немає')).toHaveLength(4)
    expect(screen.getByText(/^95\s250\sгрн$/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Наступний місяць/ })).toBeEnabled()
  })

  it('межі місяців: від січня 2026 до поточного; адреса поза межами — поточний місяць', async () => {
    // січень 2026: назад не можна; порівняння з груднем 2025 — «даних немає»
    wrap('/?m=2026-01')
    expect(await screen.findByText('Фінанси за січень')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Попередній місяць/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Наступний місяць/ })).toBeEnabled()
    expect(screen.getAllByText('За грудень даних немає').length).toBeGreaterThan(0)
    // місяць до 2026 або майбутній в адресі — поточний (листопад 2026)
    for (const m of ['2025-12', '2019-05', '2026-12', '2027-03']) {
      cleanup()
      wrap(`/?m=${m}`)
      expect(await screen.findByText('Фінанси за листопад')).toBeInTheDocument()
      expect(screen.getByText('Листопад 2026')).toBeInTheDocument()
    }
  })

  it('грудень 2026: попередні місяці доступні, майбутні — ні', async () => {
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'))
    wrap('/')
    expect(await screen.findByText('Фінанси за грудень')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Попередній місяць/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Наступний місяць/ })).toBeDisabled()
  })

  it('новий рік за Києвом: січень 2027 відкривається сам, грудень 2026 — назад', async () => {
    vi.setSystemTime(new Date('2026-12-31T22:30:00Z')) // у Києві вже 01.01.2027
    wrap('/')
    expect(await screen.findByText('Січень 2027')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Наступний місяць/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Попередній місяць/ }))
    expect(await screen.findByText('Грудень 2026')).toBeInTheDocument()
  })

  it('пояснення прибутку й маржинальності відкриваються за потреби', async () => {
    wrap('/')
    expect(screen.queryByText(/Розрахунковий прибуток бізнесу/)).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Що таке «Прибуток бізнесу»?' }))
    expect(screen.getByText(/Не є залишком грошей на рахунку/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Що таке «Маржинальність бізнесу»?' }))
    expect(screen.getByText(/на кожні 100 грн вартості завершених робіт/)).toBeInTheDocument()
  })

  it("активні об'єкти — компактно; завершені не показуються; без «вартість не вказана»", async () => {
    wrap('/')
    const link = await screen.findByRole('link', { name: /вул\. Нова 1/ })
    expect(link).toHaveAttribute('href', '/objects/A')
    expect(within(link).getByText(/Оплачено 20\s000 грн з 50\s000 грн/)).toBeInTheDocument()
    expect(screen.queryByText('вул. Сонячна 5')).not.toBeInTheDocument()
    expect(screen.queryByText(/не вказана/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Пошук')).not.toBeInTheDocument()
    expect(screen.queryByText('Останні операції')).not.toBeInTheDocument()
    expect(screen.queryByText('Нагадування')).not.toBeInTheDocument()
  })

  it('швидкі дії — одразу під вибором місяця, перед фінансами', async () => {
    wrap('/')
    const actions = await screen.findByRole('region', { name: 'Швидкі дії' })
    const finance = await screen.findByText('Фінанси за листопад')
    // DOCUMENT_POSITION_FOLLOWING = 4: фінанси йдуть після швидких дій
    expect(actions.compareDocumentPosition(finance) & 4).toBe(4)
    expect(within(actions).getAllByRole('button')).toHaveLength(4)
  })

  it('швидкі дії відкривають наявні форми', async () => {
    wrap('/')
    fireEvent.click(await screen.findByRole('button', { name: 'Додати оплату' }))
    fireEvent.click(screen.getByRole('button', { name: 'Додати витрату' }))
    fireEvent.click(screen.getByRole('button', { name: 'Нова закупівля' }))
    expect(quick.mock.calls.map((c) => c[0])).toEqual(['payment', 'expense', 'purchase'])
    fireEvent.click(screen.getByRole('button', { name: "Новий об'єкт" }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('стан складу: низький залишок і «Залишки в нормі»', async () => {
    wrap('/')
    // залишок 13, мінімум 20 — нижче мінімуму
    expect(await screen.findByText('1 позиція на мінімумі або нижче')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Штукатурка/ })).toHaveAttribute(
      'href',
      '/stock/items/pl',
    )
    const items = DATA.items as { min_stock: number | null }[]
    const saved = items[0]!.min_stock
    try {
      // рівно на мінімумі (13 з 13) — теж потрібно поповнити, як у картці товару
      items[0]!.min_stock = 13
      cleanup()
      wrap('/')
      expect(await screen.findByText('1 позиція на мінімумі або нижче')).toBeInTheDocument()
      // вище мінімуму (13 при мінімумі 10) — в нормі
      items[0]!.min_stock = 10
      cleanup()
      wrap('/')
      expect(await screen.findByText('Залишки в нормі.')).toBeInTheDocument()
    } finally {
      items[0]!.min_stock = saved
    }
  })
})
