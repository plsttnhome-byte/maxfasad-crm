import { describe, expect, it } from 'vitest'
import { BACKUP_TABLES, backupFileName, backupReminder, backupTotals, photoFile } from './backup'

type Rows = Parameters<typeof backupTotals>[0]
const empty = () => Object.fromEntries(BACKUP_TABLES.map((t) => [t, []])) as unknown as Rows

describe('backupTotals', () => {
  it('рахує нескасовані суми до копійки', () => {
    const t = empty()
    t.client_payments = [
      { amount: 1000.1, cancelled_at: null },
      { amount: 0.2, cancelled_at: null },
      { amount: 500, cancelled_at: '2026-12-01T00:00:00Z' },
    ]
    t.expenses = [{ amount: 99.99, cancelled_at: null }]
    t.purchases = [
      { total: 1000, cancelled_at: null },
      { total: 7, cancelled_at: 'x' },
    ]
    t.sales = [{ amount_received: 300, cancelled_at: null }]
    t.items = [{ stock_value: 151543 }, { stock_value: 0.01 }]
    t.objects = [
      { final_profit: 8600, completed_at: '2026-12-10T10:00:00Z' },
      { final_profit: null, completed_at: null },
    ]
    expect(backupTotals(t)).toEqual({
      payments: '1000.30',
      expenses: '99.99',
      purchases: '1000.00',
      sales_received: '300.00',
      stock_value: '151543.01',
      completed_profit: '8600.00',
    })
  })
})

describe('backupReminder', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  it('нагадує через 7 днів після останньої копії', () => {
    expect(backupReminder('2026-12-14T12:00:00Z', '2026-01-01T00:00:00Z', now)).toEqual({
      due: false,
      days: 6,
    })
    expect(backupReminder('2026-12-13T12:00:00Z', '2026-01-01T00:00:00Z', now)).toEqual({
      due: true,
      days: 7,
    })
  })
  it('без жодної копії — лише після першого тижня роботи', () => {
    expect(backupReminder(null, '2026-12-15T00:00:00Z', now)).toEqual({ due: false, days: null })
    expect(backupReminder(null, '2026-12-10T00:00:00Z', now)).toEqual({ due: true, days: null })
  })
})

describe('імена', () => {
  it('файл копії й фото', () => {
    expect(backupFileName('2026-12-11')).toBe('maxfasad-копія-2026-12-11.zip')
    expect(photoFile('u/o/1.jpg')).toBe('photos/u/o/1.jpg')
  })
})
