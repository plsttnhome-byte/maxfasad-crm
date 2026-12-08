import { History } from 'lucide-react'
import { formatDate, formatMoneyExact } from '@/lib/format'
import {
  compactPair,
  eventTitle,
  groupHistory,
  type HistoryChange,
  type HistoryEvent,
  type HistoryPart,
  type HistoryRow,
} from '@/lib/history'
import { toKopecks } from '@/lib/money'

type Describe = (
  field: string,
  value: unknown,
  row: HistoryRow,
  state: Record<string, unknown> | null,
) => string

const MONEY_FIELDS = new Set(['amount'])
const DATE_FIELDS = new Set(['date'])

/**
 * Історія змін запису для всіх карток операцій. Записи operation_history одного збереження
 * (зміна Максом і автоматичний перерахунок) показуються ОДНІЄЮ подією: «Змінено кількість і дату»
 * з рядками «Кількість: 5 → 6 тубус», «Собівартість: 1 473 → 1 768 грн» (див. `groupHistory`).
 * `fields` — які поля показувати і як їх назвати (або функція — для записів різних таблиць);
 * `format` — власний опис значення (напр. назва категорії); `rowLabel` — підпис рядка (товар
 * рядка продажу). Немає змін — блоку немає.
 */
export function HistoryList({
  rows,
  fields,
  format,
  rowLabel,
}: {
  rows: HistoryRow[]
  fields: Record<string, string> | ((row: HistoryRow) => Record<string, string>)
  /**
   * `state` — повний стан рядка з того самого боку («було» або «стало»), щоб показати похідне
   * число (напр. автоматичну ціну одиниці); null — стан не остаточний, похідних чисел не показувати.
   */
  format?: (
    field: string,
    value: unknown,
    row: HistoryRow,
    state: Record<string, unknown> | null,
  ) => string | undefined
  rowLabel?: (row: HistoryRow) => string | undefined
}) {
  const fieldsFor = typeof fields === 'function' ? fields : () => fields
  const events = groupHistory(rows, fieldsFor)
  if (events.length === 0) return null

  const describe: Describe = (field, value, row, state) => {
    const custom = format?.(field, value, row, state)
    if (custom !== undefined) return custom
    // історія — точно: 800,10 → 800,40 не має виглядати як «800 → 800»
    if (MONEY_FIELDS.has(field)) return formatMoneyExact(toKopecks(value as number))
    if (DATE_FIELDS.has(field) && typeof value === 'string') return formatDate(value)
    return value === '' || value === null || value === undefined ? '—' : String(value)
  }

  return (
    <section className="grid min-w-0 gap-2">
      <h3 className="eyebrow flex items-center gap-1.5">
        <History className="size-3.5" /> Історія змін
      </h3>
      <ol className="grid min-w-0 gap-2 text-sm">
        {events.map((e) => (
          <HistoryEventItem key={e.id} event={e} describe={describe} rowLabel={rowLabel} />
        ))}
      </ol>
    </section>
  )
}

function HistoryEventItem({
  event: e,
  describe,
  rowLabel,
}: {
  event: HistoryEvent
  describe: Describe
  rowLabel?: (row: HistoryRow) => string | undefined
}) {
  // підпис рядка (товар рядка продажу); для заголовка й простих записів підпису немає
  const labelled = e.parts.map((p) => ({ part: p, label: rowLabel?.(p.row) }))
  return (
    <li className="grid min-w-0 gap-1 rounded-lg bg-muted/60 px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-semibold">{eventTitle(e)}</span>
        <time dateTime={e.at} className="text-xs text-muted-foreground">
          {new Date(e.at).toLocaleString('uk-UA', {
            timeZone: 'Europe/Kyiv',
            dateStyle: 'short',
            timeStyle: 'short',
          })}
        </time>
      </div>
      {e.kind === 'recost' && (
        <p className="text-xs text-muted-foreground">
          Автоматично — після змін інших записів цього товару на складі.
        </p>
      )}
      {labelled.map(({ part, label }) => (
        <div key={part.key} className="grid min-w-0 gap-0.5">
          {label && (
            <div className="text-[13px] font-medium text-muted-foreground">
              {label}
              {part.cancelled && e.kind !== 'cancel' && !/прибрано/i.test(label)
                ? ' — скасовано'
                : ''}
            </div>
          )}
          {part.changes.map((c) => (
            <ChangeLine key={c.field} change={c} part={part} describe={describe} />
          ))}
        </div>
      ))}
      {e.kind === 'cancel' && e.reason && <div>Причина: {e.reason}</div>}
    </li>
  )
}

/** «Кількість: 5 → 6 тубус» — старе завжди першим, значення не розриваються при переносі. */
function ChangeLine({
  change: c,
  part,
  describe,
}: {
  change: HistoryChange
  part: HistoryPart
  describe: Describe
}) {
  const [before, after] = compactPair(
    describe(c.field, c.before, part.row, part.before),
    describe(c.field, c.after, part.row, part.after),
  )
  return (
    <div className="num min-w-0 [overflow-wrap:anywhere] whitespace-normal!">
      <span className="text-muted-foreground">{c.label}:</span>{' '}
      <span className={short(before)}>{before}</span>
      <span className="px-1.5 font-semibold text-muted-foreground" aria-label="змінено на">
        →
      </span>
      <span className={`font-semibold ${short(after)}`}>{after}</span>
    </div>
  )
}

/** Короткі значення (числа, суми, дати) не розриваються; довгий текст переноситься. */
const short = (text: string) =>
  /^[−+-]?\d/.test(text) && text.length <= 24 ? 'whitespace-nowrap' : ''
