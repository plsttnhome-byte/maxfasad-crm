import { History } from 'lucide-react'
import type { Tables } from '@/lib/database.types'
import { formatDate, formatMoney } from '@/lib/format'
import { toKopecks } from '@/lib/money'

type HistoryRow = Tables<'operation_history'>

const MONEY_FIELDS = new Set(['amount'])
const DATE_FIELDS = new Set(['date'])

/**
 * Історія змін запису з operation_history: «Сума: 1 500 грн → 1 200 грн».
 * `fields` — які поля показувати і як їх назвати (або функція — для записів різних таблиць);
 * `format` — власний опис значення (напр. назва категорії); `rowLabel` — підпис запису (напр. товар рядка).
 */
export function HistoryList({
  rows,
  fields,
  format,
  rowLabel,
}: {
  rows: HistoryRow[]
  fields: Record<string, string> | ((row: HistoryRow) => Record<string, string>)
  format?: (field: string, value: unknown, row: HistoryRow) => string | undefined
  rowLabel?: (row: HistoryRow) => string | undefined
}) {
  if (rows.length === 0) return null

  const describe = (field: string, value: unknown, row: HistoryRow): string => {
    const custom = format?.(field, value, row)
    if (custom !== undefined) return custom
    if (MONEY_FIELDS.has(field)) return formatMoney(toKopecks(value as number))
    if (DATE_FIELDS.has(field) && typeof value === 'string') return formatDate(value)
    return value === '' || value === null || value === undefined ? '—' : String(value)
  }

  return (
    <section className="grid min-w-0 gap-2">
      <h3 className="eyebrow flex items-center gap-1.5">
        <History className="size-3.5" /> Історія змін
      </h3>
      <ol className="grid min-w-0 gap-2 text-sm">
        {rows.map((r) => {
          const before = r.old_values as Record<string, unknown>
          const after = r.new_values as Record<string, unknown>
          const labels = typeof fields === 'function' ? fields(r) : fields
          const label = rowLabel?.(r)
          const changes = Object.keys(labels).filter(
            (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
          )
          return (
            <li key={r.id} className="min-w-0 rounded-lg bg-muted/60 px-3 py-2">
              <span className="text-xs text-muted-foreground">
                {new Date(r.changed_at).toLocaleString('uk-UA', {
                  timeZone: 'Europe/Kyiv',
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
                {' · '}
                {r.action === 'cancel'
                  ? 'скасовано'
                  : r.source === 'recost'
                    ? 'перераховано'
                    : 'змінено'}
                {label ? ` · ${label}` : ''}
              </span>
              {changes.map((k) => (
                <div key={k} className="num [overflow-wrap:anywhere] whitespace-normal!">
                  {labels[k]}: {describe(k, before[k], r)} → {describe(k, after[k], r)}
                </div>
              ))}
              {r.action === 'cancel' &&
                typeof after.cancel_reason === 'string' &&
                after.cancel_reason && <div>Причина: {after.cancel_reason}</div>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
