import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { monthPeriod, type Period, periodMonth, shiftMonth } from '@/lib/calc/finance'
import { monthName } from '@/lib/compare'
import { formatDate, todayKyiv } from '@/lib/format'

const ISO = /^\d{4}-\d{2}-\d{2}$/

/**
 * Найперший рік у перемикачах періоду («Фінанси», «Головна»): облік — з 2026. Останній — поточний
 * рік (місяць) за Києвом, тож нові місяці й роки з'являються самі.
 */
export const FIRST_YEAR = 2026
/** Найперший місяць перемикачів: «2026-01». */
export const FIRST_MONTH = `${FIRST_YEAR}-01`

/** Період з адреси: `?m=2026-11` або `?from=…&to=…`; за замовчуванням — поточний місяць (Київ). */
export function usePeriod(): [Period, (p: Period) => void] {
  const [params, setParams] = useSearchParams()
  const from = params.get('from')
  const to = params.get('to')
  const m = params.get('m')
  const today = todayKyiv()
  let period: Period
  let fromAddress = true
  if (from && to && ISO.test(from) && ISO.test(to) && from <= to) period = { from, to }
  else if (m && /^\d{4}-\d{2}$/.test(m)) period = monthPeriod(m)
  else {
    // «Фінанси» з меню (без періоду в адресі) — останній вибраний сьогодні період, інакше поточний місяць
    fromAddress = false
    period = readRemembered(today) ?? monthPeriod(today.slice(0, 7))
  }

  const { from: shownFrom, to: shownTo } = period
  useEffect(() => {
    if (fromAddress) remember({ from: shownFrom, to: shownTo }, today)
  }, [fromAddress, shownFrom, shownTo, today])

  const setPeriod = (p: Period) => {
    remember(p, today)
    const next = new URLSearchParams(params)
    next.delete('m')
    next.delete('from')
    next.delete('to')
    const ym = periodMonth(p)
    if (ym) next.set('m', ym)
    else {
      next.set('from', p.from)
      next.set('to', p.to)
    }
    setParams(next, { replace: true })
  }
  return [period, setPeriod]
}

/** Календарний рік як період: 01.01 – 31.12. */
/**
 * Пам'ять вибраного періоду між розділами CRM: sessionStorage — живе, доки відкрита вкладка; при
 * новому відкритті CRM її немає (поточний місяць). Запис діє лише в день, коли його зробили, — щоб
 * вкладка, яку на телефоні не закривають тижнями, наступного дня теж відкривала поточний місяць.
 */
const REMEMBER_KEY = 'maxfasad.finance.period'

function readRemembered(today: string): Period | null {
  try {
    const raw = sessionStorage.getItem(REMEMBER_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { from?: unknown; to?: unknown; day?: unknown }
    if (v.day !== today || typeof v.from !== 'string' || typeof v.to !== 'string') return null
    if (!ISO.test(v.from) || !ISO.test(v.to) || v.from > v.to) return null
    return { from: v.from, to: v.to }
  } catch {
    return null
  }
}

function remember(p: Period, today: string): void {
  try {
    sessionStorage.setItem(REMEMBER_KEY, JSON.stringify({ from: p.from, to: p.to, day: today }))
  } catch {
    // без сховища (приватний режим) — просто без пам'яті
  }
}

export function yearPeriod(year: number): Period {
  return { from: `${year}-01-01`, to: `${year}-12-31` }
}

/** Рік, якщо період — рівно календарний рік, інакше null. */
export function periodYear(p: Period): number | null {
  const y = Number(p.from.slice(0, 4))
  return p.from === `${y}-01-01` && p.to === `${y}-12-31` ? y : null
}

export type PeriodKind = 'month' | 'year' | 'custom'

export function periodKind(p: Period): PeriodKind {
  if (periodMonth(p)) return 'month'
  if (periodYear(p) !== null) return 'year'
  return 'custom'
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** «Листопад 2026», «2026 рік» або «01.11.2026 – 15.11.2026». */
export function periodTitle(p: Period): string {
  const ym = periodMonth(p)
  if (ym) return `${capital(monthName(ym))} ${ym.slice(0, 4)}`
  const y = periodYear(p)
  if (y !== null) return `${y} рік`
  return `${formatDate(p.from)} – ${formatDate(p.to)}`
}

/**
 * Як назвати період у заголовках карток: «Гроші за березень», «= За місяць». Рік поточний —
 * без року («за березень»), інший — з роком («за березень 2025»).
 */
export function periodWords(
  p: Period,
  today = todayKyiv(),
): { for: string; span: string; inThis: string } {
  const ym = periodMonth(p)
  if (ym) {
    const year = ym.slice(0, 4) === today.slice(0, 4) ? '' : ` ${ym.slice(0, 4)}`
    return { for: `за ${monthName(ym)}${year}`, span: 'За місяць', inThis: 'в цьому місяці' }
  }
  const y = periodYear(p)
  if (y !== null) return { for: `за ${y} рік`, span: 'За рік', inThis: 'в цьому році' }
  return { for: 'за період', span: 'За період', inThis: 'у цьому періоді' }
}

/** Перші категорії групи малими літерами: «оренда, пальне, інструменти» (решта — «…»). */
export function categoryList(names: readonly string[], max = 3): string {
  const shown = names.slice(0, max).map((n) => n.toLocaleLowerCase('uk-UA'))
  return shown.join(', ') + (names.length > max ? '…' : '')
}

/** Готові періоди для «Період»: останні 3 / 6 / 12 місяців (повні місяці, включно з поточним). */
export function recentMonths(today: string, count: number): Period {
  const ym = today.slice(0, 7)
  return { from: monthPeriod(shiftMonth(ym, -(count - 1))).from, to: today }
}

/**
 * Місяці графіка «Динаміка»: для місяця — увесь календарний рік цього місяця (січень–грудень, вибраний
 * місяць виділяє сам графік); для року — його 12; для довільного періоду — його місяці (не більше 24
 * останніх).
 */
export function chartMonths(p: Period): string[] {
  const ym = periodMonth(p)
  const start = ym ? `${ym.slice(0, 4)}-01` : p.from.slice(0, 7)
  const end = ym ? `${ym.slice(0, 4)}-12` : p.to.slice(0, 7)
  const out: string[] = []
  for (let m = start; m <= end; m = shiftMonth(m, 1)) out.push(m)
  return out.slice(-24)
}
