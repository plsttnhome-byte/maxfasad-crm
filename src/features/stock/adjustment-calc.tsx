import { lineTotalKopecks, unitPriceOf } from '@/lib/calc/stock'
import { formatDate, formatMoneyExact, formatPrice, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { toCalcLines } from './adjustments'
import { type LayerSource, type StockRow, useAdjustmentCalc, useRecordSources } from './api'

/** Частина списання з однієї партії: скільки взято, на яку суму (копійки), звідки партія. */
export type CalcLine = { qty: number; kopecks: number; layer: LayerSource & { date: string } }

// Число й одиниця не розриваються між рядками (нерозривний пробіл): «2 м²», «100 грн».
const NB = '\u00A0'
const nbMoney = (text: string) => text.replace(/ грн$/, `${NB}грн`)
const qtyUnit = (qty: number | string | null | undefined, unit: string) =>
  unit ? `${formatQty(qty)}${NB}${unit}` : formatQty(qty)
const price = (value: number | string | null | undefined) => nbMoney(formatPrice(value))
// у розрахунках — до копійки, щоб «кількість × ціна = сума» сходилось
const money = (kopecks: number) => nbMoney(formatMoneyExact(kopecks))

/** «закупівля від 01.12.2026 — 10 м² по 100 грн». */
function sourceText(layer: CalcLine['layer'], unit: string): string {
  const p = layer.purchase
  if (!p) return `закупівля від ${formatDate(layer.date)}`
  return `закупівля від ${formatDate(p.date)} — ${qtyUnit(p.qty, unit)} по ${price(p.unit_cost)}`
}

/** «3 м² × 100 грн = 300 грн» — кількість × ціна одиниці = сума. */
function calcText(qty: number, kopecks: number, unit: string): string {
  return `${qtyUnit(qty, unit)} × ${price(unitPriceOf(kopecks, qty))} = ${money(kopecks)}`
}

/**
 * Рядок партії: ціна — фактична ціна самої закупівлі (як її ввели), коли кількість × ця ціна дає
 * саме вартість партії; інакше (вартість партії змінила ручна ціна списання) — вартість / кількість.
 */
function lineText(l: CalcLine, unit: string): string {
  const p = l.layer.purchase
  const own =
    p && lineTotalKopecks(String(l.qty), String(p.unit_cost)) === l.kopecks ? p.unit_cost : null
  if (own === null) return calcText(l.qty, l.kopecks, unit)
  return `${qtyUnit(l.qty, unit)} × ${price(own)} = ${money(l.kopecks)}`
}

/** Кілька закупівель — окремими компактними рядками: розрахунок і під ним джерело. */
function SourceLines({ lines, unit }: { lines: CalcLine[]; unit: string }) {
  return (
    <ul className="grid min-w-0 gap-1">
      {lines.map((l, i) => (
        <li key={i} className="grid min-w-0 break-words" translate="no">
          <span className="font-semibold tabular-nums">{lineText(l, unit)}</span>
          <span className="text-muted-foreground">{sourceText(l.layer, unit)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Звідки автоматична ціна у формі: одна закупівля — «Джерело: …»; кілька — окремими рядками. */
export function FifoSource({ lines, unit }: { lines: CalcLine[]; unit: string }) {
  const [only] = lines
  if (lines.length === 1 && only) {
    return (
      <p className="break-words" translate="no">
        Джерело: {sourceText(only.layer, unit)}.
      </p>
    )
  }
  return (
    <div className="grid min-w-0 gap-1">
      <p>Джерела — спершу найстаріша закупівля:</p>
      <SourceLines lines={lines} unit={unit} />
    </div>
  )
}

/**
 * Картка коригування: що сталося, вплив на прибуток і гроші, «Як розраховано» — кількість × ціна,
 * джерело ціни (найстаріші закупівлі або вручну); для ручної ціни — скільки було б автоматично і
 * куди пішла різниця (на решту залишку товару, один раз).
 */
export function AdjustmentCalcBlock({ row }: { row: StockRow }) {
  const active = !row.cancelled_at
  const calc = useAdjustmentCalc(row.id ?? undefined, active)
  const unit = row.unit_name ?? ''
  const qty = Number(row.qty ?? 0)
  const kopecks = toKopecks(row.amount ?? 0)
  const count = row.reason === 'count'
  const surplus = Boolean(row.is_inflow)
  const manual = Boolean(row.price_manual)
  const lines: CalcLine[] = (calc.data?.lines ?? []).map((l) => ({
    qty: Number(l.qty),
    kopecks: toKopecks(l.value),
    layer: l.layer,
  }))
  const fifoKopecks = lines.reduce((s, l) => s + l.kopecks, 0)
  const diff = kopecks - fifoKopecks

  return (
    <div className="grid gap-2 text-sm">
      {count ? (
        // старий перерахунок: функцію прибрано з CRM, запис лишився в історії як скасований
        <div className="grid gap-0.5">
          <p className="font-semibold break-words">
            Перерахунок прибрано з CRM — запис залишився лише в історії.
          </p>
          <p className="break-words">
            Різниця на момент скасування:{' '}
            {qty === 0
              ? 'без різниці'
              : `${surplus ? '+' : '−'}${formatQty(qty)} ${unit} на ${money(kopecks)}`}
            .
          </p>
        </div>
      ) : (
        <p className="font-semibold break-words">
          Списано {formatQty(qty)} {unit} зі складу.
        </p>
      )}
      <p className="text-[13px] text-muted-foreground">
        {count
          ? 'Склад і прибуток цей запис не враховують. Гроші не рухались.'
          : 'Гроші не рухались; сума зменшує прибуток місяця як «Списання складу».'}
      </p>
      {qty !== 0 && !count && (
        <section
          aria-label="Як розраховано"
          className="grid gap-1 rounded-lg bg-muted/60 px-3 py-2.5"
        >
          <span className="text-[13px] font-semibold">Як розраховано</span>
          <ul className="grid min-w-0 gap-1 text-[13px]">
            <li className="font-semibold break-words tabular-nums" translate="no">
              {calcText(qty, kopecks, unit)}
            </li>
            <li>
              {manual ? 'Ціна введена вручну.' : 'Ціну визначено за найстарішими закупівлями.'}
            </li>
            {!active && <li>Запис скасовано — склад його більше не враховує.</li>}
            {active && !surplus && !manual && lines.length === 1 && lines[0] && (
              <li className="break-words" translate="no">
                Джерело: {sourceText(lines[0].layer, unit)}.
              </li>
            )}
            {active && !surplus && !manual && lines.length > 1 && (
              <li className="grid min-w-0 gap-1">
                <span>Джерела — спершу найстаріша закупівля:</span>
                <SourceLines lines={lines} unit={unit} />
              </li>
            )}
            {active && !surplus && manual && lines.length > 0 && (
              <>
                <li className="grid min-w-0 gap-1">
                  <span translate="no">
                    Автоматично (за найстарішими закупівлями) було б {money(fifoKopecks)}:
                  </span>
                  <SourceLines lines={lines} unit={unit} />
                </li>
                {diff !== 0 && (
                  <li className="break-words">
                    Різницю {money(Math.abs(diff))} CRM {diff > 0 ? 'зняла з' : 'додала до'}{' '}
                    вартості решти залишку цього товару — сума врахована один раз.
                  </li>
                )}
              </>
            )}
          </ul>
        </section>
      )}
    </div>
  )
}

/**
 * Собівартість за FIFO: кожна партія окремим рядком — «7 м² × 100 грн = 700 грн» і під ним
 * «закупівля від 01.12.2026 — 10 м² по 100 грн»; кілька партій — спершу найстаріша.
 */
export function CostBreakdown({ lines, unit }: { lines: CalcLine[]; unit: string }) {
  if (lines.length === 0) return null
  return (
    <div className="grid min-w-0 gap-1">
      {lines.length > 1 && <p>Спершу найстаріша закупівля:</p>}
      <SourceLines lines={lines} unit={unit} />
    </div>
  )
}

/**
 * Збережений запис (використання, рядок продажу): з яких закупівель його собівартість. Скасований
 * запис партій уже не тримає — тоді блоку немає.
 */
export function RecordCostSources({
  column,
  id,
  unit,
}: {
  column: 'usage_id' | 'sale_item_id'
  id: string | null | undefined
  unit: string
}) {
  const sources = useRecordSources(column, id ?? undefined)
  if (!id || !sources.data || sources.data.length === 0) return null
  return (
    <section
      aria-label="Звідки собівартість"
      className="grid min-w-0 gap-1 rounded-lg bg-muted/60 px-3 py-2.5 text-[13px]"
    >
      <span className="font-semibold">Собівартість — за найстарішими закупівлями</span>
      <CostBreakdown lines={toCalcLines(sources.data)} unit={unit} />
    </section>
  )
}
