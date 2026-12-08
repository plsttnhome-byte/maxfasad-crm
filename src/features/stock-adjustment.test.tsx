import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { todayKyiv } from '@/lib/format'
import { AdjustmentFormSheet } from './stock/adjustment-form'
import type { Item, StockRow } from './stock/api'
import { StockRecordSheet } from './stock/record-sheet'

const rpc = vi.fn()
/** Відповідь точного перегляду бази (`preview_stock_change`); null — база ще без `self`. */
let preview: (args: Record<string, unknown>) => unknown = () => ({ changes: [] })
/** Виклики збереження й скасування (без перегляду). */
const saves = () => rpc.mock.calls.filter((c) => c[0] !== 'preview_stock_change')
/** Що повертає кожна таблиця (решта — порожньо). */
let tables: Record<string, unknown[]> = {}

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
  ])
    chain[m] = () => chain
  const data = tables[name] ?? []
  chain.then = (resolve: (x: unknown) => void) => resolve({ data, error: null, count: data.length })
  return chain
}

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({ from: (name: string) => table(name), rpc }),
}))

const ITEM = {
  id: 'x',
  name: 'ТЕСТ Списання',
  unit_id: 'u',
  unit: { name: 'м²' },
  group_name: '',
  stock_qty: 15,
  stock_value: 1700,
  avg_cost: 113.3333,
  last_purchase_price: 120,
  min_stock: null,
  default_sale_price: null,
  notes: '',
  archived_at: null,
} as unknown as Item

/** Партії після закупівель 10 × 100 (01.12), 10 × 120 (02.12) і використання 5. */
const LAYERS = [
  {
    id: 'l1',
    date: '2026-12-01',
    remaining_qty: 5,
    remaining_value: 500,
    purchase: { date: '2026-12-01', qty: 10, unit_cost: 100 },
  },
  {
    id: 'l2',
    date: '2026-12-02',
    remaining_qty: 10,
    remaining_value: 1200,
    purchase: { date: '2026-12-02', qty: 10, unit_cost: 120 },
  },
]

function renderForm(
  item: Item = ITEM,
  lastDate: string | null = '2026-12-03',
  adjustment: StockRow | null = null,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <AdjustmentFormSheet
        open
        onOpenChange={() => {}}
        item={item}
        lastDate={lastDate}
        adjustment={adjustment}
      />
    </QueryClientProvider>,
  )
}

const qtyInput = () => screen.getByLabelText(/^Скільки списати/)
const summary = () => screen.getByRole('status', { name: 'Підсумок' })
const priceBox = () => screen.getByRole('group', { name: 'Вартість одиниці' })

/** Збереження: `data: 'new-id'`; перегляд — з `preview`. `save` — інша відповідь збереження. */
function routeRpc(save: unknown = { data: 'new-id', error: null }) {
  rpc
    .mockReset()
    .mockImplementation(async (fn: string, args: { p_args: Record<string, unknown> }) =>
      fn === 'preview_stock_change' ? { data: preview(args.p_args), error: null } : save,
    )
}

/** Відповідь бази: списання на свою дату — сума й партії. */
const exactSelf = (
  total: number,
  lines: { qty: number; value: number; date: string; unit_cost: number }[],
  autoTotal = total,
) => ({
  changes: [],
  self: {
    total,
    auto_total: autoTotal,
    qty: lines.reduce((a, l) => a + l.qty, 0),
    manual: autoTotal !== total,
    lines: lines.map((l, i) => ({
      qty: l.qty,
      value: l.value,
      layer: {
        id: `l${i + 1}`,
        date: l.date,
        seq: i + 1,
        purchase: { date: l.date, qty: 10, unit_cost: l.unit_cost },
      },
    })),
  },
})

beforeEach(() => {
  preview = () => ({ changes: [] })
  routeRpc()
  tables = { stock_layers: LAYERS }
})

describe('Списати зі складу', () => {
  it('одна дія без вибору: заголовок, пояснення, без «Перерахунку»', () => {
    renderForm()
    expect(screen.getByRole('heading', { name: 'Списати зі складу' })).toBeInTheDocument()
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    expect(document.body).toHaveTextContent(
      'Коли матеріал загубили, зіпсували, пошкодили або він більше непридатний.',
    )
    expect(document.body).not.toHaveTextContent(/Перерахунок|Фактично на складі/)
  })

  it('списання: ціна автоматично за найстарішими закупівлями з джерелом; підсумок перед кнопкою', async () => {
    renderForm()
    fireEvent.change(qtyInput(), { target: { value: '3' } })
    const box = await waitFor(() => {
      const b = priceBox()
      expect(b).toHaveTextContent('100 грн/м²')
      return b
    })
    expect(box).toHaveTextContent('Автоматично за найстарішими закупівлями')
    expect(box).toHaveTextContent('Джерело: закупівля від 01.12.2026 — 10 м² по 100 грн.')
    expect(box).toHaveTextContent('Можна змінити вручну.')
    // ні бухгалтерського «FIFO», ні незрозумілої середньої ціни залишку
    expect(document.body).not.toHaveTextContent(/FIFO|113,33/)
    expect(summary()).toHaveTextContent(/Буде списано 3 м² на 300\sгрн/)
    expect(summary()).toHaveTextContent(/Сума зменшить прибуток за \S+\. Гроші не рухаються/)
    // підсумок стоїть у нижній панелі разом із кнопкою
    expect(summary().parentElement).toContainElement(
      screen.getByRole('button', { name: 'Підтвердити списання' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc).toHaveBeenCalledWith('save_stock_adjustment', {
      p_item_id: 'x',
      p_date: todayKyiv(),
      p_reason: 'writeoff',
      p_qty: '3',
      p_unit_cost: null,
      p_comment: '',
      p_id: null,
    })
  })

  it('кілька закупівель: окремі рядки, що переносяться (5 × 100 + 2 × 120)', async () => {
    renderForm()
    fireEvent.change(qtyInput(), { target: { value: '7' } })
    const box = await waitFor(() => {
      const b = priceBox()
      expect(b).toHaveTextContent('105,71 грн/м²')
      return b
    })
    expect(box).toHaveTextContent('Джерела — спершу найстаріша закупівля:')
    const lines = within(box).getAllByRole('listitem')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveTextContent('5 м² × 100 грн = 500 грн')
    expect(lines[0]).toHaveTextContent('закупівля від 01.12.2026 — 10 м² по 100 грн')
    expect(lines[1]).toHaveTextContent('2 м² × 120 грн = 240 грн')
    // рядки переносяться (без «nowrap»), формулу браузер не перекладає
    for (const li of lines) {
      expect(li).toHaveClass('break-words')
      expect(li).not.toHaveClass('num')
      expect(li).toHaveAttribute('translate', 'no')
    }
    expect(summary()).toHaveTextContent(/Буде списано 7 м² на 740\sгрн/)
  })

  it('ручна зміна ціни: стартує з автоматичної, видно «введено вручну», можна повернути', async () => {
    renderForm()
    fireEvent.change(qtyInput(), { target: { value: '3' } })
    await waitFor(() => expect(priceBox()).toHaveTextContent('100 грн/м²'))
    fireEvent.click(screen.getByRole('button', { name: 'Змінити ціну вручну' }))
    const input = screen.getByLabelText('Вартість одиниці, грн/м² — введено вручну')
    expect(input).toHaveValue('100')
    // поруч — автоматична ціна за закупівлями для порівняння
    const auto = screen.getByRole('group', { name: 'Автоматична ціна' })
    expect(auto).toHaveTextContent('Автоматична ціна: 100 грн/м²')
    expect(auto).toHaveTextContent('Джерело: закупівля від 01.12.2026 — 10 м² по 100 грн.')
    fireEvent.change(input, { target: { value: '110' } })
    expect(auto).toHaveTextContent('Автоматична ціна: 100 грн/м² · ручна: 110 грн/м²')
    expect(summary()).toHaveTextContent(/Буде списано 3 м² на 330\sгрн/)

    fireEvent.click(screen.getByRole('button', { name: 'Повернути автоматичну ціну' }))
    expect(priceBox()).toHaveTextContent('Автоматично за найстарішими закупівлями')
    fireEvent.click(screen.getByRole('button', { name: 'Змінити ціну вручну' }))
    fireEvent.change(screen.getByLabelText(/введено вручну/), { target: { value: '110' } })
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_reason: 'writeoff', p_unit_cost: '110' })
  })

  it('списання датою раніше за інші записи — точна сума від бази на ту дату', async () => {
    preview = (a) =>
      a.p_date === '2026-12-01' && a.p_qty === '2'
        ? exactSelf(200, [{ qty: 2, value: 200, date: '2026-12-01', unit_cost: 100 }])
        : { changes: [] }
    renderForm()
    expect(screen.getByLabelText('Дата')).toHaveAttribute('min', '2020-01-01')
    fireEvent.change(qtyInput(), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-12-01' } })
    await waitFor(() => expect(summary()).toHaveTextContent(/Буде списано 2 м² на 200\sгрн/))
    expect(priceBox()).toHaveTextContent('100 грн/м²')
    expect(priceBox()).toHaveTextContent(
      'Пораховано на 01.12.2026 — з урахуванням усіх записів товару до цієї дати.',
    )
    expect(document.body).not.toHaveTextContent(/приблизно/i)
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]?.[1]).toMatchObject({ p_reason: 'writeoff', p_date: '2026-12-01' })
  })

  /**
   * Ручний тест 06.12.2026: закупівлі 01.12 10 × 100, 02.12 10 × 120; використання 03.12 (5) і
   * 06.12 (3) — сьогодні лишилось 2 × 100 + 10 × 120. Списання 4 м²: на 02.12 — 4 × 100 = 400 (а
   * не 2 × 100 + 2 × 120 = 440 із нинішніх партій); на 06.12 — справді 440.
   */
  describe('сценарій 02.12 / 06.12', () => {
    const TODAY_LAYERS = [
      { ...LAYERS[0]!, remaining_qty: 2, remaining_value: 200 },
      { ...LAYERS[1]!, remaining_qty: 10, remaining_value: 1200 },
    ]
    const ITEM_12 = { ...ITEM, stock_qty: 12, stock_value: 1400 } as Item
    beforeEach(() => {
      tables = { stock_layers: TODAY_LAYERS }
      preview = (a) =>
        a.p_date === '2026-12-02' && a.p_qty === '4'
          ? exactSelf(400, [{ qty: 4, value: 400, date: '2026-12-01', unit_cost: 100 }])
          : { changes: [] }
    })

    it('02.12: рівно 400 грн — 4 × 100 з закупівлі 01.12; до відповіді бази не підтвердити', async () => {
      renderForm(ITEM_12, '2026-12-06')
      fireEvent.change(qtyInput(), { target: { value: '4' } })
      fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-12-02' } })
      // поки база рахує — без суми й без підтвердження
      expect(summary()).toHaveTextContent('Рахуємо точну суму на 02.12.2026…')
      expect(summary()).not.toHaveTextContent(/440/)
      expect(screen.getByRole('button', { name: 'Підтвердити списання' })).toBeDisabled()
      await waitFor(() => expect(summary()).toHaveTextContent(/Буде списано 4 м² на 400\sгрн/))
      expect(priceBox()).toHaveTextContent('100 грн/м²')
      expect(priceBox()).toHaveTextContent('Джерело: закупівля від 01.12.2026 — 10 м² по 100 грн.')
      expect(document.body).not.toHaveTextContent(/440|110 грн|120 грн|приблизно/i)
      const confirm = screen.getByRole('button', { name: 'Підтвердити списання' })
      expect(confirm).toBeEnabled()
      fireEvent.click(confirm)
      await waitFor(() => expect(saves()).toHaveLength(1))
      expect(saves()[0]?.[1]).toMatchObject({ p_date: '2026-12-02', p_qty: '4', p_unit_cost: null })
    })

    it('06.12 (після всіх записів): 440 грн = 2 × 100 + 2 × 120 — нинішні партії і є станом на дату', async () => {
      renderForm(ITEM_12, '2026-12-06')
      fireEvent.change(qtyInput(), { target: { value: '4' } })
      fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-12-06' } })
      await waitFor(() => expect(summary()).toHaveTextContent(/Буде списано 4 м² на 440\sгрн/))
      const lines = within(priceBox()).getAllByRole('listitem')
      expect(lines[0]).toHaveTextContent('2 м² × 100 грн = 200 грн')
      expect(lines[0]).toHaveTextContent('закупівля від 01.12.2026')
      expect(lines[1]).toHaveTextContent('2 м² × 120 грн = 240 грн')
      expect(lines[1]).toHaveTextContent('закупівля від 02.12.2026')
      expect(rpc).not.toHaveBeenCalledWith('preview_stock_change', expect.anything())
    })

    it('база не може точно порахувати (без відповіді) — пояснення, підтвердити не можна', async () => {
      preview = () => ({ changes: [] }) // стара функція бази: без `self`
      renderForm(ITEM_12, '2026-12-06')
      fireEvent.change(qtyInput(), { target: { value: '4' } })
      fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-12-02' } })
      expect(await within(summary()).findByRole('alert')).toHaveTextContent(
        'Не вдалося точно порахувати суму на цю дату. Спробуйте ще раз — без точної суми списання не зберігається.',
      )
      expect(summary()).not.toHaveTextContent(/грн/)
      expect(screen.getByRole('button', { name: 'Підтвердити списання' })).toBeDisabled()
      expect(saves()).toHaveLength(0)
    })
  })

  it('списанню не вистачає товару на свою дату — пояснення ще до підтвердження', async () => {
    preview = () => ({
      changes: [],
      error: 'Не вистачає товару «ТЕСТ»: на 01.11.2026 було б 0 м², а списується 2',
    })
    renderForm()
    fireEvent.change(qtyInput(), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-11-01' } })
    expect(await within(summary()).findByRole('alert')).toHaveTextContent(
      'Не вистачає товару «ТЕСТ»: на 01.11.2026 було б 0 м², а списується 2. На цю дату на складі ще не було стільки товару — поставте пізнішу дату або меншу кількість.',
    )
    expect(screen.getByRole('button', { name: 'Підтвердити списання' })).toBeDisabled()
    expect(saves()).toHaveLength(0)
  })

  it('списання понад залишок — помилка без запису', async () => {
    renderForm()
    fireEvent.change(qtyInput(), { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    expect(await screen.findByText('На складі лише 15 м²')).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('повідомлення бази без «FIFO»: Максу — «Поверніть автоматичну ціну»', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        message:
          'Списується весь залишок «ТЕСТ» (06.12.2026): сума має дорівнювати вартості на складі — 1 700,00 грн. Залиште ціну за FIFO',
      },
    })
    renderForm()
    fireEvent.change(qtyInput(), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Поверніть автоматичну ціну$/)
    expect(alert).not.toHaveTextContent(/FIFO/)
  })
})

const WRITEOFF_ROW = {
  id: 'w1',
  owner_id: 'o',
  kind: 'adjustment',
  date: '2026-12-04',
  seq: 1,
  item_id: 'x',
  item_name: 'ТЕСТ Списання',
  unit_name: 'м²',
  qty: 3,
  unit_cost: 100,
  amount: 300,
  object_id: null,
  object_address: null,
  comment: '',
  cancelled_at: null,
  cancel_reason: '',
  created_at: '2026-12-04T10:00:00Z',
  used_after: false,
  sale_id: null,
  buyer: null,
  reason: 'writeoff',
  is_inflow: false,
  price_manual: false,
} as StockRow

/** Старий перерахунок після міграції: скасований, лишився лише в історії. */
const LEGACY_COUNT_ROW = {
  ...WRITEOFF_ROW,
  id: 'c1',
  reason: 'count',
  amount: 300,
  cancelled_at: '2026-12-07T10:00:00Z',
  cancel_reason: 'Перерахунок прибрано з CRM',
} as StockRow

/** Після списання W1 (3 з першої закупівлі): у першій лишилось 2, друга ціла. */
function editTables() {
  const p1 = { date: '2026-12-01', qty: 10, unit_cost: 100 }
  const p2 = { date: '2026-12-02', qty: 10, unit_cost: 120 }
  tables = {
    stock_layers: [
      {
        id: 'l1',
        date: '2026-12-01',
        seq: 1,
        remaining_qty: 2,
        remaining_value: 200,
        purchase: p1,
      },
      {
        id: 'l2',
        date: '2026-12-02',
        seq: 2,
        remaining_qty: 10,
        remaining_value: 1200,
        purchase: p2,
      },
    ],
    stock_allocations: [
      { qty: 3, value: 300, layer: { id: 'l1', date: '2026-12-01', seq: 1, purchase: p1 } },
    ],
    stock_revaluations: [],
  }
}

describe('Змінити списання', () => {
  it('товар і дату не змінюють; та сама кількість — з тієї ж закупівлі; зберігається з p_id', async () => {
    editTables()
    renderForm({ ...ITEM, stock_qty: 12 }, null, WRITEOFF_ROW)
    expect(screen.getByRole('heading', { name: 'Змінити списання' })).toBeInTheDocument()
    expect(screen.getByLabelText('Дата')).toBeDisabled()
    const box = await waitFor(() => {
      const b = priceBox()
      expect(b).toHaveTextContent('100 грн/м²')
      return b
    })
    expect(box).toHaveTextContent('Джерело: закупівля від 01.12.2026 — 10 м² по 100 грн.')
    fireEvent.change(qtyInput(), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_id: 'w1',
      p_reason: 'writeoff',
      p_qty: '4',
      p_unit_cost: null,
    })
  })

  it('ручна ціна наявного списання підставляється у форму', () => {
    editTables()
    renderForm({ ...ITEM, stock_qty: 12 }, null, {
      ...WRITEOFF_ROW,
      unit_cost: 110,
      amount: 330,
      price_manual: true,
    })
    expect(screen.getByLabelText(/введено вручну/)).toHaveValue('110')
  })
})

describe('Змінити списання: ручна ціна → автоматична → інша кількість', () => {
  /**
   * «ТЕСТ Коригування»: закупівлі 10 × 100 і 10 × 120; списання 3 вручну по 110 (330 грн).
   * FIFO взяло 3 × 100 = 300 з першої партії; різницю 30 база зняла з решти (−11,05 і −18,95).
   */
  function manualTables(later: unknown[] = []) {
    const p1 = { date: '2026-12-06', qty: 10, unit_cost: 100 }
    const p2 = { date: '2026-12-06', qty: 10, unit_cost: 120 }
    tables = {
      stock_layers: [
        {
          id: 'l1',
          date: '2026-12-06',
          seq: 1,
          remaining_qty: 7,
          remaining_value: 688.95,
          purchase: p1,
        },
        {
          id: 'l2',
          date: '2026-12-06',
          seq: 2,
          remaining_qty: 10,
          remaining_value: 1181.05,
          purchase: p2,
        },
      ],
      stock_allocations: [
        { qty: 3, value: 300, layer: { id: 'l1', date: '2026-12-06', seq: 1, purchase: p1 } },
      ],
      stock_revaluations: [
        { amount: -11.05, layer_id: 'l1' },
        { amount: -18.95, layer_id: 'l2' },
      ],
      v_stock_history: later,
    }
  }
  const MANUAL_ROW = {
    ...WRITEOFF_ROW,
    date: '2026-12-06',
    seq: 5,
    unit_cost: 110,
    amount: 330,
    price_manual: true,
  } as StockRow
  const STOCK_15 = { ...ITEM, name: 'ТЕСТ Коригування', stock_qty: 15, stock_value: 1670 } as Item

  it('повернути автоматичну ціну й змінити кількість на 4: точно 100 грн/м² і 400 грн', async () => {
    manualTables()
    renderForm(STOCK_15, null, MANUAL_ROW)
    expect(screen.getByLabelText(/введено вручну/)).toHaveValue('110')
    const auto = await screen.findByRole('group', { name: 'Автоматична ціна' })
    await waitFor(() =>
      expect(auto).toHaveTextContent('Автоматична ціна: 100 грн/м² · ручна: 110 грн/м²'),
    )
    expect(summary()).toHaveTextContent(/Буде списано 3 м² на 330\sгрн/)

    fireEvent.click(screen.getByRole('button', { name: 'Повернути автоматичну ціну' }))
    // та сама кількість — та сама ціна, що до ручної
    await waitFor(() => expect(priceBox()).toHaveTextContent('100 грн/м²'))
    expect(summary()).toHaveTextContent(/Буде списано 3 м² на 300\sгрн/)

    fireEvent.change(qtyInput(), { target: { value: '4' } })
    await waitFor(() => expect(summary()).toHaveTextContent(/Буде списано 4 м² на 400\sгрн/))
    expect(priceBox()).toHaveTextContent('100 грн/м²')
    expect(priceBox()).toHaveTextContent('Джерело: закупівля від 06.12.2026 — 10 м² по 100 грн.')
    // ні наближеної ціни, ні «приблизно»
    expect(document.body).not.toHaveTextContent(/98,9|396|Приблизно|приблизно/)

    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_id: 'w1',
      p_reason: 'writeoff',
      p_qty: '4',
      p_unit_cost: null,
    })
  })

  it('більше за першу партію: 12 м² = 10 × 100 + 2 × 120 = 1 240 грн', async () => {
    manualTables()
    renderForm(STOCK_15, null, MANUAL_ROW)
    fireEvent.click(await screen.findByRole('button', { name: 'Повернути автоматичну ціну' }))
    fireEvent.change(qtyInput(), { target: { value: '12' } })
    await waitFor(() => expect(summary()).toHaveTextContent(/Буде списано 12 м² на 1\s240\sгрн/))
    const lines = within(priceBox()).getAllByRole('listitem')
    expect(lines[0]).toHaveTextContent('10 м² × 100 грн = 1 000 грн')
    expect(lines[1]).toHaveTextContent('2 м² × 120 грн = 240 грн')
  })

  it('після списання товар ще використовували — більша кількість: точна сума від бази', async () => {
    manualTables([
      { ...MANUAL_ROW, id: 'u9', kind: 'usage', seq: 9, reason: null, price_manual: null },
    ])
    preview = (a) =>
      a.p_id === 'w1' && a.p_qty === '4' && a.p_unit_cost === null
        ? exactSelf(400, [{ qty: 4, value: 400, date: '2026-12-06', unit_cost: 100 }])
        : { changes: [] }
    renderForm(STOCK_15, null, MANUAL_ROW)
    fireEvent.click(await screen.findByRole('button', { name: 'Повернути автоматичну ціну' }))
    fireEvent.change(qtyInput(), { target: { value: '4' } })
    await waitFor(() => expect(summary()).toHaveTextContent(/Буде списано 4 м² на 400\sгрн/))
    expect(priceBox()).toHaveTextContent(
      'Пораховано на 06.12.2026 — з урахуванням усіх записів товару до цієї дати.',
    )
    expect(document.body).not.toHaveTextContent(/приблизно/i)
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]?.[1]).toMatchObject({ p_id: 'w1', p_qty: '4', p_unit_cost: null })
  })

  it('ручна ціна лишається ручною: 4 × 110 = 440 грн', async () => {
    manualTables()
    renderForm(STOCK_15, null, MANUAL_ROW)
    fireEvent.change(qtyInput(), { target: { value: '4' } })
    expect(summary()).toHaveTextContent(/Буде списано 4 м² на 440\sгрн/)
    fireEvent.click(screen.getByRole('button', { name: 'Підтвердити списання' }))
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_id: 'w1', p_qty: '4', p_unit_cost: '110' })
  })
})

describe('Списання в історії: розрахунок, скасування; старі перерахунки', () => {
  function renderSheet(row: StockRow) {
    tables = { ...tables, items: [ITEM] }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <StockRecordSheet record={row} onClose={() => {}} />
      </QueryClientProvider>,
    )
  }

  it('автоматична ціна: «3 м² × 100 грн = 300 грн», джерело — закупівля, без «FIFO»', async () => {
    editTables()
    renderSheet(WRITEOFF_ROW)
    const sheet = await screen.findByRole('dialog', { name: /^Списання зі складу · ТЕСТ Списання/ })
    expect(sheet).toHaveTextContent('Списано 3 м² зі складу.')
    expect(sheet).toHaveTextContent(/−300\sгрн/)
    const calc = within(sheet).getByRole('region', { name: 'Як розраховано' })
    expect(within(calc).getByText(/^3\sм²\s×\s100\sгрн\s=\s300\sгрн$/)).toHaveAttribute(
      'translate',
      'no',
    )
    expect(calc).toHaveTextContent('Ціну визначено за найстарішими закупівлями.')
    expect(
      await within(calc).findByText(/Джерело: закупівля від 01\.12\.2026 — 10 м² по 100 грн\./),
    ).toBeInTheDocument()
    expect(sheet).not.toHaveTextContent(/FIFO|Перерахунок/)
  })

  it('ручна ціна: скільки було б автоматично і куди пішла різниця', async () => {
    editTables()
    tables.stock_revaluations = [{ amount: -30 }]
    renderSheet({ ...WRITEOFF_ROW, unit_cost: 110, amount: 330, price_manual: true })
    const sheet = await screen.findByRole('dialog', { name: /Списання зі складу/ })
    const calc = within(sheet).getByRole('region', { name: 'Як розраховано' })
    expect(calc).toHaveTextContent(/3 м² × 110 грн = 330\sгрн/)
    expect(calc).toHaveTextContent('Ціна введена вручну.')
    expect(
      await within(calc).findByText(/Автоматично \(за найстарішими закупівлями\) було б 300\sгрн/),
    ).toBeInTheDocument()
    expect(calc).toHaveTextContent(
      /Різницю 30\sгрн CRM зняла з вартості решти залишку цього товару — сума врахована один раз/,
    )
  })

  it('скасування списання вимагає причину', async () => {
    renderSheet(WRITEOFF_ROW)
    fireEvent.click(await screen.findByRole('button', { name: /Скасувати/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Скасувати списання 3 м²?' })
    expect(dialog).toHaveTextContent('3 м² повернеться на склад')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати списання' }))
    expect(await within(dialog).findByText('Вкажіть причину скасування')).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByLabelText('Причина'), { target: { value: 'помилка' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Скасувати списання' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('cancel_stock_adjustment', {
        p_id: 'w1',
        p_reason: 'помилка',
      }),
    )
  })

  /**
   * Знімки operation_history з ручного тесту 06.12.2026 (як у базі): 3 м² автоматично (100) →
   * вручну 110 → автоматично й 4 м² → скасовано. Кожне збереження — зміна Максом + перерахунок.
   */
  function historyRows(recostDelayMs = 4) {
    const snap = (qty: number, unit_cost: number | null, total_cost: number) => ({
      qty,
      unit_cost,
      total_cost,
      comment: '',
      cancelled_at: null,
      cancel_reason: '',
    })
    const row = (
      id: string,
      at: string,
      source: 'user' | 'recost',
      old_values: object,
      new_values: object,
      action = 'update',
    ) => ({
      id,
      owner_id: 'o',
      table_name: 'stock_adjustments',
      record_id: 'w1',
      action,
      source,
      old_values,
      new_values,
      changed_at: at,
    })
    const later = (iso: string) => new Date(Date.parse(iso) + recostDelayMs).toISOString()
    return [
      row('h1', '2026-12-06T18:04:20.749Z', 'user', snap(-3, null, 300), snap(-3, 110, 300)),
      row(
        'h2',
        later('2026-12-06T18:04:20.749Z'),
        'recost',
        snap(-3, 110, 300),
        snap(-3, 110, 330),
      ),
      row('h3', '2026-12-06T18:05:17.644Z', 'user', snap(-3, 110, 330), snap(-4, null, 330)),
      row(
        'h4',
        later('2026-12-06T18:05:17.644Z'),
        'recost',
        snap(-4, null, 330),
        snap(-4, null, 400),
      ),
      row(
        'h5',
        '2026-12-06T18:05:48.006Z',
        'user',
        snap(-4, null, 400),
        {
          ...snap(-4, null, 400),
          cancelled_at: '2026-12-06T18:05:48.001Z',
          cancel_reason: 'тест',
        },
        'cancel',
      ),
    ]
  }
  const CANCELLED_WRITEOFF = {
    ...WRITEOFF_ROW,
    qty: 4,
    amount: 400,
    cancelled_at: '2026-12-06T18:05:48.001Z',
    cancel_reason: 'тест',
  } as StockRow
  const historyEvents = async () => {
    const heading = await screen.findByText('Історія змін')
    const list = heading.closest('section')!.querySelector('ol')!
    return within(list)
      .getAllByRole('listitem')
      .map((li) => (li.textContent ?? '').replace(/\s+/g, ' '))
  }

  it('історія редагування: 3 м² × 110 грн → 4 м² автоматично (100 грн), було → стало', async () => {
    tables = { ...tables, operation_history: historyRows() }
    renderSheet(CANCELLED_WRITEOFF)
    const [cancel, second, first] = await historyEvents()
    // нові — зверху
    expect(cancel).toMatch(/^Скасовано/)
    expect(cancel).toContain('Причина: тест')
    expect(second).toContain('Кількість: 3→4 м²')
    expect(second).toContain('Ціна одиниці: 110 грн→автоматично (100 грн)')
    expect(second).toContain('Сума: 330→400 грн')
    expect(first).toContain('Ціна одиниці: автоматично (100 грн)→110 грн')
    expect(first).toContain('Сума: 300→330 грн')
    const all = [cancel, second, first].join(' | ')
    expect(all).not.toMatch(/Різниця|Фактично на складі|−3|−4|-3|-4/)
    expect(all).not.toContain('автоматично (110')
  })

  it('стан після збереження не остаточний (перерахунок окремою подією) — без вигаданої ціни', async () => {
    tables = { ...tables, operation_history: historyRows(2000) }
    renderSheet(CANCELLED_WRITEOFF)
    const events = await historyEvents()
    // зміна Максом: сума ще стара (330 на 4 м²) — числа «82,50 грн» не показуємо
    const edit = events.find((e) => e.includes('Ціна одиниці: 110 грн→'))!
    expect(edit).toContain('Ціна одиниці: 110 грн→автоматично')
    expect(edit).not.toMatch(/автоматично \(/)
    // окремий перерахунок і «було» наступних подій — достовірні
    expect(events.join(' | ')).toContain('Сума: 330→400 грн')
    expect(events.join(' | ')).not.toContain('82,5')
  })

  it('старий перерахунок: лише в історії як скасований — з різницею, сумою й причиною, без дій', async () => {
    renderSheet(LEGACY_COUNT_ROW)
    const sheet = await screen.findByRole('dialog', { name: /^Перерахунок \(прибрано з CRM\)/ })
    expect(sheet).toHaveTextContent('Перерахунок прибрано з CRM — запис залишився лише в історії.')
    expect(sheet).toHaveTextContent(/Різниця на момент скасування: −3 м² на 300\sгрн/)
    expect(sheet).toHaveTextContent('Склад і прибуток цей запис не враховують.')
    expect(sheet).toHaveTextContent(/Скасовано 07\.12\.2026 · Перерахунок прибрано з CRM/)
    expect(within(sheet).queryByRole('region', { name: 'Як розраховано' })).not.toBeInTheDocument()
    expect(
      within(sheet).queryByRole('button', { name: /Змінити|Скасувати/ }),
    ).not.toBeInTheDocument()
  })

  it('старий перерахунок в історії змін: «Різниця» зі знаком (−57 → −58 шт), як у картці', async () => {
    // знімки як у «Пінопласт ПСБ-С 25, 50 мм»: нестача 54 → 59 → 57 → 58, потім скасовано
    const snap = (qty: number, total_cost: number) => ({
      qty,
      counted_qty: 12,
      unit_cost: null,
      total_cost,
      comment: '',
      cancelled_at: null,
      cancel_reason: '',
    })
    const row = (
      id: string,
      at: string,
      source: string,
      o: object,
      n: object,
      action = 'update',
    ) => ({
      id,
      owner_id: 'o',
      table_name: 'stock_adjustments',
      record_id: 'c1',
      action,
      source,
      old_values: o,
      new_values: n,
      changed_at: at,
    })
    tables = {
      ...tables,
      operation_history: [
        row('a', '2026-12-06T13:45:00Z', 'recost', snap(-54, 2268), snap(-59, 2478)),
        row('b', '2026-12-06T13:47:00Z', 'recost', snap(-59, 2478), snap(-57, 2394)),
        row('c', '2026-12-06T13:49:00Z', 'user', snap(-57, 2394), snap(-58, 2436)),
        row(
          'd',
          '2026-12-06T16:48:00Z',
          'user',
          snap(-58, 2436),
          {
            ...snap(-58, 2436),
            cancelled_at: '2026-12-06T16:48:00Z',
            cancel_reason: 'Перерахунок прибрано з CRM',
          },
          'cancel',
        ),
      ],
    }
    renderSheet({ ...LEGACY_COUNT_ROW, qty: 58, amount: 2436, unit_name: 'шт' } as StockRow)
    const heading = await screen.findByText('Історія змін')
    const text = (heading.closest('section')!.textContent ?? '').replace(/\s+/g, ' ')
    expect(text).toContain('Різниця: −57→−58 шт')
    expect(text).toContain('Різниця: −59→−57 шт')
    expect(text).toContain('Різниця: −54→−59 шт')
    expect(text).toContain('Сума: 2 394→2 436 грн')
    expect(text).not.toMatch(/Кількість:|Різниця: 5/)
  })

  it('списання в історії змін — і далі «Кількість» без мінуса (старий перерахунок не зачіпає)', async () => {
    const snap = (qty: number, total_cost: number) => ({
      qty,
      unit_cost: null,
      total_cost,
      comment: '',
      cancelled_at: null,
      cancel_reason: '',
    })
    tables = {
      ...tables,
      operation_history: [
        {
          id: 'w-h1',
          owner_id: 'o',
          table_name: 'stock_adjustments',
          record_id: 'w1',
          action: 'update',
          source: 'user',
          old_values: snap(-3, 300),
          new_values: snap(-4, 400),
          changed_at: '2026-12-06T10:00:00Z',
        },
      ],
    }
    renderSheet(WRITEOFF_ROW)
    const heading = await screen.findByText('Історія змін')
    const text = (heading.closest('section')!.textContent ?? '').replace(/\s+/g, ' ')
    expect(text).toContain('Кількість: 3→4 м²')
    expect(text).not.toMatch(/Різниця|−3|−4/)
  })
})

describe('Картка використання: собівартість за FIFO і її джерела', () => {
  const USAGE_ROW = {
    ...WRITEOFF_ROW,
    id: 'u1',
    kind: 'usage',
    reason: null,
    object_id: 'obj',
    object_address: 'вул. Садова 10',
    qty: 12,
    unit_cost: 108.3333,
    amount: 1300,
    price_manual: null,
  } as StockRow
  const p1 = { date: '2026-12-01', qty: 10, unit_cost: 100 }
  const p2 = { date: '2026-12-02', qty: 10, unit_cost: 120 }

  function renderUsage(row: StockRow, allocations?: unknown[]) {
    tables = {
      items: [ITEM],
      stock_allocations: allocations ?? [
        { qty: 5, value: 600, layer: { id: 'l2', date: '2026-12-02', seq: 2, purchase: p2 } },
        { qty: 7, value: 700, layer: { id: 'l1', date: '2026-12-01', seq: 1, purchase: p1 } },
      ],
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <StockRecordSheet record={row} onClose={() => {}} />
      </QueryClientProvider>,
    )
  }

  it('збережене використання: кожна партія — кількість × ціна = сума і закупівля, спершу найстаріша', async () => {
    renderUsage(USAGE_ROW)
    const sources = await screen.findByRole('region', { name: 'Звідки собівартість' })
    expect(sources).toHaveTextContent('Собівартість — за найстарішими закупівлями')
    const lines = within(sources).getAllByRole('listitem')
    expect(lines[0]).toHaveTextContent(/7\sм² × 100\sгрн = 700\sгрн/)
    expect(lines[0]).toHaveTextContent('закупівля від 01.12.2026 — 10 м² по 100 грн')
    expect(lines[1]).toHaveTextContent(/5\sм² × 120\sгрн = 600\sгрн/)
    expect(lines[1]).toHaveTextContent('закупівля від 02.12.2026 — 10 м² по 120 грн')
    // без середньої ціни за одиницю
    expect(document.body).not.toHaveTextContent(/108,33|собівартість за одиницю/)
  })

  it('ціна в рядку партії — фактична ціна закупівлі (33,3333), а не сума / кількість', async () => {
    const p3 = { date: '2026-12-03', qty: 3, unit_cost: 33.3333 }
    renderUsage({ ...USAGE_ROW, qty: 3, amount: 223.33 } as StockRow, [
      // 1 × 33,3333 = 33,33 — ціна самої закупівлі
      { qty: 1, value: 33.33, layer: { id: 'l3', date: '2026-12-03', seq: 3, purchase: p3 } },
      // вартість партії змінила ручна ціна списання (2 × 100 ≠ 190) — тоді вартість / кількість
      { qty: 2, value: 190, layer: { id: 'l4', date: '2026-12-04', seq: 4, purchase: p2 } },
    ])
    const sources = await screen.findByRole('region', { name: 'Звідки собівартість' })
    const lines = within(sources).getAllByRole('listitem')
    // сума партії — до копійки, щоб розрахунок сходився: 1 × 33,3333 = 33,33
    expect(lines[0]).toHaveTextContent(/1\sм² × 33,3333\sгрн = 33,33\sгрн/)
    expect(lines[0]).toHaveTextContent(/закупівля від 03\.12\.2026 — 3\sм² по 33,3333\sгрн/)
    expect(lines[1]).toHaveTextContent(/2\sм² × 95\sгрн = 190\sгрн/)
  })

  it('скасоване використання — без джерел, лише кількість і сума на момент скасування', async () => {
    renderUsage({ ...USAGE_ROW, cancelled_at: '2026-12-07T10:00:00Z', cancel_reason: 'помилка' })
    expect(await screen.findByText(/12 м² — собівартість на момент скасування/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Звідки собівартість' })).not.toBeInTheDocument()
  })
})
