import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanName, resolveGroupName } from './stock/api'
import { ItemFormSheet } from './stock/item-form'

const saveItem = vi.fn()
const createUnit = vi.fn()
const state = { movements: [] as unknown[] }

const UNITS = [
  { id: 'u-pc', name: 'шт', sort: 1, is_hidden: false },
  { id: 'u-bag', name: 'мішок', sort: 2, is_hidden: false },
  { id: 'u-old', name: 'пачка', sort: 3, is_hidden: true },
]
const ITEMS = [
  { id: 'i1', name: 'Клей', group_name: 'Клеї' },
  { id: 'i2', name: 'Пінопласт', group_name: 'Утеплювач' },
  { id: 'i3', name: 'Дюбель', group_name: '' },
]

vi.mock('./settings/api', () => ({
  useDictionary: () => ({ data: UNITS }),
}))

vi.mock('./stock/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('./stock/api')>()
  return {
    ...real,
    useItems: () => ({ data: ITEMS }),
    useStockHistory: () => ({ data: state.movements }),
    useSaveItem: () => ({ mutateAsync: saveItem }),
    useCreateUnit: () => ({ mutateAsync: createUnit, isPending: false }),
  }
})

const item = {
  id: 'i1',
  name: 'Клей для пінопласту',
  unit_id: 'u-bag',
  unit: { name: 'мішок' },
  group_name: 'Клеї',
  stock_qty: 0,
  stock_value: 0,
  avg_cost: null,
  last_purchase_price: null,
  min_stock: null,
  default_sale_price: null,
  notes: '',
  archived_at: null,
} as unknown as Parameters<typeof ItemFormSheet>[0]['item']

function open(props: Partial<Parameters<typeof ItemFormSheet>[0]> = {}) {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <ItemFormSheet open onOpenChange={() => {}} {...props} />
    </QueryClientProvider>,
  )
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const saveForm = () => fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }))
const saved = () =>
  saveItem.mock.calls.at(-1)?.[0] as { id?: string; values: Record<string, unknown> }

beforeEach(() => {
  saveItem.mockReset().mockResolvedValue('new-item')
  createUnit.mockReset().mockResolvedValue('u-new')
  state.movements = []
})

describe('Новий товар: усі поля одразу', () => {
  it('група, мінімум, ціна продажу й нотатки видно без «Ще дані»', () => {
    open()
    expect(screen.queryByRole('button', { name: /Ще дані/ })).not.toBeInTheDocument()
    for (const l of [
      'Назва',
      'Одиниця',
      'Група',
      'Мінімальний залишок',
      'Ціна продажу, грн',
      'Нотатки',
    ]) {
      expect(screen.getByLabelText(l)).toBeInTheDocument()
    }
  })

  it('наявна одиниця й наявна група', async () => {
    open()
    type('Назва', 'Клей армувальний')
    choose('Одиниця', 'u-bag')
    choose('Група', 'Клеї')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(createUnit).not.toHaveBeenCalled()
    expect(saved().values).toMatchObject({ unit_id: 'u-bag', group_name: 'Клеї' })
  })

  it("без групи й без необов'язкових полів", async () => {
    open()
    type('Назва', 'Дюбель 10×160')
    choose('Одиниця', 'u-pc')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(saved().values).toEqual({
      name: 'Дюбель 10×160',
      unit_id: 'u-pc',
      group_name: '',
      min_stock: null,
      default_sale_price: null,
      notes: '',
    })
  })
})

describe('Одиниця: або зі списку, або нова', () => {
  it('«+ Нова» ховає список і скидає вибір; товар отримує саме нову одиницю', async () => {
    open()
    type('Назва', 'Фарба')
    choose('Одиниця', 'u-pc')
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[0]!)
    expect(screen.queryByLabelText('Одиниця')).not.toBeInTheDocument()
    type('Нова одиниця', '  відро ')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(createUnit).toHaveBeenCalledWith({ name: 'відро', sort: 4 })
    expect(saved().values.unit_id).toBe('u-new')
  })

  it('«Зі списку» скидає введену нову; без вибору — «Виберіть одиницю»', async () => {
    open()
    type('Назва', 'Фарба')
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[0]!)
    type('Нова одиниця', 'відро')
    fireEvent.click(screen.getByRole('button', { name: 'Зі списку' }))
    expect(screen.getByLabelText('Одиниця')).toHaveValue('')
    saveForm()
    expect(await screen.findByText('Виберіть одиницю')).toBeInTheDocument()
    expect(createUnit).not.toHaveBeenCalled()
    expect(saveItem).not.toHaveBeenCalled()
    // повернувшись до нової, поле порожнє
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[0]!)
    expect(screen.getByLabelText('Нова одиниця')).toHaveValue('')
  })

  it('нова з назвою наявної (інший регістр) — береться наявна, без дубля', async () => {
    open()
    type('Назва', 'Сітка')
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[0]!)
    type('Нова одиниця', ' Мішок ')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(createUnit).not.toHaveBeenCalled()
    expect(saved().values.unit_id).toBe('u-bag')
  })

  it('нова з назвою схованої — пояснення, товар не зберігається', async () => {
    open()
    type('Назва', 'Сітка')
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[0]!)
    type('Нова одиниця', 'пачка')
    saveForm()
    expect(await screen.findByText(/схована в Налаштуваннях/)).toBeInTheDocument()
    expect(createUnit).not.toHaveBeenCalled()
    expect(saveItem).not.toHaveBeenCalled()
  })

  it('порожня нова одиниця — підказка', async () => {
    open()
    type('Назва', 'Сітка')
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[0]!)
    saveForm()
    expect(await screen.findByText('Вкажіть назву нової одиниці')).toBeInTheDocument()
  })
})

describe('Група: вибір, нова, без групи', () => {
  it('нова група зберігається; наявна в іншому регістрі не дублюється', async () => {
    open()
    type('Назва', 'Грунтовка')
    choose('Одиниця', 'u-pc')
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[1]!)
    type('Нова група', '  Грунтовки   глибокі ')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(saved().values.group_name).toBe('Грунтовки глибокі')

    saveItem.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Зі списку' }))
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[1]!)
    type('Нова група', ' клеї ')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(saved().values.group_name).toBe('Клеї')
  })
})

describe('Зміна товару', () => {
  it('інша група — одним вибором, без стирання старої; «Без групи» прибирає', async () => {
    open({ item })
    expect(screen.getByLabelText('Група')).toHaveValue('Клеї')
    choose('Група', 'Утеплювач')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(saved()).toMatchObject({
      id: 'i1',
      values: { group_name: 'Утеплювач', unit_id: 'u-bag' },
    })

    choose('Група', '')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalledTimes(2))
    expect(saved().values.group_name).toBe('')
  })

  it('нова група під час зміни', async () => {
    open({ item })
    fireEvent.click(screen.getAllByRole('button', { name: '+ Нова' })[1]!)
    type('Нова група', 'Декор')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(saved().values.group_name).toBe('Декор')
  })

  it('одиницю без руху можна змінити; з рухом — заблоковано, без «+ Нова»', async () => {
    open({ item })
    choose('Одиниця', 'u-pc')
    saveForm()
    await waitFor(() => expect(saveItem).toHaveBeenCalled())
    expect(saved().values.unit_id).toBe('u-pc')
  })

  it('товар із рухом: одиниця заблокована', () => {
    state.movements = [{ id: 'm1' }]
    open({ item })
    expect(screen.getByLabelText('Одиниця')).toBeDisabled()
    // лишається одна «+ Нова» — для групи
    expect(screen.getAllByRole('button', { name: '+ Нова' })).toHaveLength(1)
  })
})

describe('назви груп', () => {
  it('зайві пробіли прибираються; збіг без огляду на регістр — наявне написання', () => {
    expect(cleanName('  Клеї   фасадні ')).toBe('Клеї фасадні')
    expect(resolveGroupName(' УТЕПЛЮВАЧ ', ['Клеї', 'Утеплювач'])).toBe('Утеплювач')
    expect(resolveGroupName('Декор', ['Клеї'])).toBe('Декор')
  })
})
