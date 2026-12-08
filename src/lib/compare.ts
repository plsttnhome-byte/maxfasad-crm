/**
 * Порівняння з попереднім періодом — словами, без «+» і «−» (Головна й «Фінанси»):
 * «На 40 410 грн більше, ніж у жовтні», «За вересень даних немає».
 * Різниця — між самими значеннями (копійки), показана в цілих гривнях.
 */
import { type Period, periodMonth } from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { formatDate, formatMoney } from '@/lib/format'

/** Місцевий відмінок місяця: «у жовтні», «у лютому». */
const MONTH_LOCATIVE = [
  'січні',
  'лютому',
  'березні',
  'квітні',
  'травні',
  'червні',
  'липні',
  'серпні',
  'вересні',
  'жовтні',
  'листопаді',
  'грудні',
]
/** Назва місяця для «за …»: «за жовтень». */
const MONTH_NAME = [
  'січень',
  'лютий',
  'березень',
  'квітень',
  'травень',
  'червень',
  'липень',
  'серпень',
  'вересень',
  'жовтень',
  'листопад',
  'грудень',
]

const monthIndex = (ym: string) => Number(ym.slice(5, 7)) - 1

/** `2026-10` → «жовтні» (для «ніж у жовтні»). */
export function monthLocative(ym: string): string {
  return MONTH_LOCATIVE[monthIndex(ym)] ?? ''
}

/** `2026-10` → «жовтень» (для «за жовтень»). */
export function monthName(ym: string): string {
  return MONTH_NAME[monthIndex(ym)] ?? ''
}

/** Як назвати період у реченні: «у жовтні» / «за жовтень» або «за 30.10.2026 – 09.11.2026». */
export type PeriodLabel = { in: string; for: string }

export function periodLabel(p: Period): PeriodLabel {
  const ym = periodMonth(p)
  if (ym) return { in: `у ${monthLocative(ym)}`, for: `за ${monthName(ym)}` }
  const range = `${formatDate(p.from)} – ${formatDate(p.to)}`
  return { in: `за ${range}`, for: `за ${range}` }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export type Comparison = {
  text: string
  /** Напрям зміни для кольору: більше / менше / без змін / немає з чим порівняти. */
  trend: 'up' | 'down' | 'same' | 'none'
}

/** Сума за період проти попереднього; без даних за попередній період різницю не вигадуємо. */
export function compareAmounts(
  cur: number,
  prev: number,
  prevLabel: PeriodLabel,
  hasPrevData: boolean,
): Comparison {
  if (!hasPrevData) return { text: `${capital(prevLabel.for)} даних немає`, trend: 'none' }
  // за точною різницею: 0,40 грн — «На 0,40 грн більше», а не «Так само»
  const diff = cur - prev
  if (diff === 0) return { text: `Так само, як ${prevLabel.in}`, trend: 'same' }
  const amount = formatMoney(Math.abs(cur - prev))
  return diff > 0
    ? { text: `На ${amount} більше, ніж ${prevLabel.in}`, trend: 'up' }
    : { text: `На ${amount} менше, ніж ${prevLabel.in}`, trend: 'down' }
}

/** Місяць проти попереднього місяця (`prevYm` — `YYYY-MM`). */
export function compareMoney(
  cur: number,
  prev: number,
  prevYm: string,
  hasPrevData: boolean,
): Comparison {
  return compareAmounts(
    cur,
    prev,
    { in: `у ${monthLocative(prevYm)}`, for: `за ${monthName(prevYm)}` },
    hasPrevData,
  )
}

/** Маржинальність попереднього періоду: «У жовтні — 32,7 %» або «За вересень даних немає». */
export function previousMargin(
  margin: number | null,
  prevLabel: PeriodLabel,
  hasPrevData: boolean,
): string {
  return hasPrevData
    ? `${capital(prevLabel.in)} — ${formatPercent(margin)}`
    : `${capital(prevLabel.for)} даних немає`
}
