import { TriangleAlert } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { formatPercent } from '@/lib/calc/layers'
import {
  type MarkupRecord,
  markupAmount,
  percentToInput,
  qtyTimesPrice,
  shownPercent,
} from '@/lib/calc/markup'
import { formatMoneyExact, formatQty } from '@/lib/format'
import { cn } from '@/lib/utils'
import { exactSigned, type MarkupWay, type MarkupWayValue, parseWay } from './markup-way-calc'

/**
 * Поле способу: перемикач «Відсоток | Ціна за <од.>», поле введення й пояснення
 * «собівартість + націнка = для клієнта»; нижче собівартості — попередження (зберегти можна).
 * `cost` — собівартість запису за FIFO (копійки) або `null`, поки її рахують.
 */
export function MarkupWayField({
  id,
  label,
  value,
  onChange,
  cost,
  qty,
  unit,
  invalid,
  error,
  name,
}: {
  id: string
  label?: string
  /** Назва матеріалу для підписів поля, коли полів кілька (вікно завершення, перехід). */
  name?: string
  value: MarkupWayValue
  onChange: (v: MarkupWayValue) => void
  cost: number | null
  qty: number
  unit: string
  invalid?: boolean
  error?: string
}) {
  const parsed = parseWay(value)
  const wrong = value.text.trim() !== '' && parsed === null
  const perUnit = unit ? `за ${unit}` : 'за одиницю'
  const setWay = (way: MarkupWay) => {
    if (way !== value.way) onChange({ way, text: '' })
  }
  const record: MarkupRecord | null =
    parsed === null
      ? null
      : { cost: cost ?? 0, qty, percent: parsed.percent, unitPrice: parsed.unitPrice }
  const client =
    record === null || (cost === null && record.unitPrice === null)
      ? null
      : record.unitPrice !== null && record.unitPrice !== undefined
        ? qtyTimesPrice(qty, record.unitPrice)
        : (cost ?? 0) + markupAmount(cost ?? 0, record.percent ?? 0)
  const markup = client === null || cost === null ? null : client - cost
  const pct =
    markup === null || cost === null
      ? null
      : parsed?.percent !== null && parsed?.percent !== undefined
        ? parsed.percent
        : shownPercent(markup, cost)

  return (
    <div className="grid gap-2">
      {label && (
        <span className="text-sm font-medium" id={`${id}-label`}>
          {label}
        </span>
      )}
      <div
        role="radiogroup"
        aria-label="Як задати ціну для клієнта"
        className="flex w-fit gap-1 rounded-full bg-muted p-1"
      >
        {(
          [
            ['percent', 'Відсоток'],
            ['price', `Ціна ${perUnit}`],
          ] as const
        ).map(([w, text]) => (
          <button
            key={w}
            type="button"
            role="radio"
            aria-checked={value.way === w}
            onClick={() => setWay(w)}
            className={cn(
              'h-8 rounded-full px-3 text-[13px] font-semibold transition-colors',
              value.way === w ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground',
            )}
          >
            {text}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-label={
            (value.way === 'percent' ? 'Націнка, %' : `Ціна для клієнта ${perUnit}, грн`) +
            (name ? `: ${name}` : '')
          }
          aria-invalid={invalid || wrong}
          value={value.text}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          className="max-w-40"
        />
        <span className="text-sm text-muted-foreground">
          {value.way === 'percent' ? '%' : `грн ${perUnit}`}
        </span>
      </div>
      {error || wrong ? (
        <p role="alert" className="text-[13px] text-destructive">
          {error ??
            (value.way === 'percent'
              ? 'Від 0 до 1000, до двох знаків: 30 або 12,5'
              : 'Ціна у форматі 400 або 400,50')}
        </p>
      ) : (
        record !== null && (
          <dl
            className="grid gap-0.5 rounded-lg bg-muted/60 px-3 py-2 text-[13px]"
            data-testid={`${id}-calc`}
          >
            <div className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-muted-foreground">Собівартість</dt>
              <dd className="num">{cost === null ? 'рахуємо…' : formatMoneyExact(cost)}</dd>
            </div>
            {record.unitPrice !== null && record.unitPrice !== undefined && (
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-muted-foreground">Ціна для клієнта</dt>
                <dd className="num">
                  {formatMoneyExact(record.unitPrice)} × {formatQty(qty)} {unit}
                </dd>
              </div>
            )}
            {/* націнка — виділена: скільки заробляє на цьому матеріалі (нижче собівартості — червоним) */}
            <div
              data-testid={`${id}-markup`}
              className={cn(
                '-mx-1.5 flex flex-wrap justify-between gap-x-3 rounded-md px-1.5 py-1 font-semibold',
                markup !== null && markup < 0
                  ? 'bg-negative-soft text-negative'
                  : 'bg-positive-soft text-positive',
              )}
            >
              <dt>
                Націнка
                {pct === null
                  ? ''
                  : ` ${record.percent !== null ? `${percentToInput(pct)} %` : `≈ ${formatPercent(pct)}`}`}
              </dt>
              <dd className="num">{markup === null ? '—' : exactSigned(markup)}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
              <dt>Для клієнта</dt>
              <dd className="num">{client === null ? '—' : formatMoneyExact(client)}</dd>
            </div>
            {markup !== null && markup < 0 && (
              <p className="mt-1 flex items-start gap-1.5 text-negative">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                Продаєте нижче собівартості: {exactSigned(markup)}. Зберегти можна.
              </p>
            )}
          </dl>
        )
      )}
    </div>
  )
}
