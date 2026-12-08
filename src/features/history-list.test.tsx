import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HistoryList } from '@/components/shared/history-list'
import { formatMoney, formatQty } from '@/lib/format'
import type { HistoryRow } from '@/lib/history'
import { toKopecks } from '@/lib/money'

let n = 0
function row(
  at: string,
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
  opts: Partial<Pick<HistoryRow, 'source' | 'action' | 'table_name' | 'record_id'>> = {},
): HistoryRow {
  n += 1
  return {
    id: `h${n}`,
    owner_id: 'me',
    table_name: opts.table_name ?? 'usages',
    record_id: opts.record_id ?? 'u1',
    action: opts.action ?? 'update',
    source: opts.source ?? 'user',
    changed_at: at,
    old_values: before,
    new_values: { ...before, ...patch },
  } as HistoryRow
}

const events = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((li) => (li.textContent ?? '').replace(/ /g, ' '))

describe('історія змін у картках операцій (спільний компонент)', () => {
  const USAGE = { qty: 'Кількість', total_cost: 'Собівартість', date: 'Дата' }
  const describeUsage = (field: string, value: unknown) => {
    if (field === 'total_cost') return formatMoney(toKopecks(value as number))
    if (field === 'qty') return `${formatQty(value as number)} тубус`
    return undefined
  }
  const s0 = { qty: 5, total_cost: 1472.97, date: '2026-12-04', cancelled_at: null }
  const s1 = { ...s0, qty: 6, date: '2026-12-05' }

  it('використання: зміна + перерахунок — одна подія «старе → нове»; окремий перерахунок окремо', () => {
    render(
      <HistoryList
        rows={[
          row('2026-12-05T11:42:01.006Z', s0, { qty: 6, date: '2026-12-05' }),
          row('2026-12-05T11:42:01.017Z', s1, { total_cost: 1767.57 }, { source: 'recost' }),
          row(
            '2026-12-06T09:00:00.000Z',
            { ...s1, total_cost: 1767.57 },
            { total_cost: 1800 },
            { source: 'recost' },
          ),
        ]}
        fields={USAGE}
        format={describeUsage}
      />,
    )
    const list = events()
    expect(list).toHaveLength(2)
    expect(list[0]).toMatch(/^Перераховано собівартість.*06\.12\.26.*Автоматично/)
    expect(list[0]).toMatch(/Собівартість: 1 768→1 800 грн/)
    expect(list[1]).toMatch(/^Змінено кількість і дату05\.12\.26, 13:42/)
    expect(list[1]).toMatch(
      /Кількість: 5→6 тубусДата: 04\.12→05\.12\.2026Собівартість: 1 473→1 768 грн$/,
    )
    expect(screen.queryByText(/перераховано$/)).not.toBeInTheDocument()
  })

  it('витрата: сума й категорія; скасування — з причиною', () => {
    render(
      <HistoryList
        rows={[
          row(
            '2026-12-01T10:00:00Z',
            { amount: 2000, category_id: 'a' },
            { amount: 1600 },
            {
              table_name: 'expenses',
            },
          ),
          row(
            '2026-12-02T10:00:00Z',
            { amount: 1600, cancelled_at: null, cancel_reason: '' },
            { cancelled_at: '2026-12-02T10:00:00Z', cancel_reason: 'Дубль' },
            { table_name: 'expenses', action: 'cancel' },
          ),
        ]}
        fields={{ amount: 'Сума', category_id: 'Категорія' }}
      />,
    )
    const list = events()
    expect(list[0]).toMatch(/^Скасовано.*Причина: Дубль$/)
    expect(list[1]).toMatch(/^Змінено суму.*Сума: 2 000→1 600 грн$/)
  })

  it('оплата: дата різних років показується повністю', () => {
    render(
      <HistoryList
        rows={[
          row(
            '2026-01-02T10:00:00Z',
            { date: '2025-12-31', amount: 100 },
            { date: '2026-01-02' },
            {
              table_name: 'client_payments',
            },
          ),
        ]}
        fields={{ amount: 'Сума', date: 'Дата' }}
      />,
    )
    expect(events()[0]).toMatch(/Змінено дату.*Дата: 31\.12\.2025→02\.01\.2026$/)
  })

  it('продаж: заголовок і рядок товару одного збереження — одна подія, рядок підписано', () => {
    const forSale = (r: HistoryRow): Record<string, string> =>
      r.table_name === 'sales'
        ? { amount_received: 'Отримано' }
        : { qty: 'Кількість', cost: 'Собівартість' }
    const line = { qty: 2, cost: 100 }
    const L = { table_name: 'sale_items', record_id: 'l1' } as const
    render(
      <HistoryList
        rows={[
          row(
            '2026-12-03T10:00:00.000Z',
            { amount_received: 1000 },
            { amount_received: 1500 },
            {
              table_name: 'sales',
              record_id: 's1',
            },
          ),
          row('2026-12-03T10:00:00.004Z', line, { qty: 3 }, L),
          row(
            '2026-12-03T10:00:00.009Z',
            { ...line, qty: 3 },
            { cost: 150 },
            {
              ...L,
              source: 'recost',
            },
          ),
        ]}
        fields={forSale}
        format={(field, value) =>
          field === 'cost' || field === 'amount_received'
            ? formatMoney(toKopecks(value as number))
            : undefined
        }
        rowLabel={(r) => (r.table_name === 'sale_items' ? 'Клей' : undefined)}
      />,
    )
    const list = events()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatch(
      /^Змінено отриману суму і кількість.*Отримано: 1 000→1 500 грнКлейКількість: 2→3Собівартість: 100→150 грн$/,
    )
  })

  it('запис ніколи не змінювали — блоку історії немає', () => {
    const { container } = render(<HistoryList rows={[]} fields={USAGE} />)
    expect(container).toBeEmptyDOMElement()
  })
})
