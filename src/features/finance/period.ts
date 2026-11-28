import { useSearchParams } from 'react-router'
import { monthPeriod, type Period, periodMonth } from '@/lib/calc/finance'
import { formatDate, todayKyiv } from '@/lib/format'

const ISO = /^\d{4}-\d{2}-\d{2}$/

/** Період з адреси: `?m=2026-11` або `?from=…&to=…`; за замовчуванням — поточний місяць (Київ). */
export function usePeriod(): [Period, (p: Period) => void] {
  const [params, setParams] = useSearchParams()
  const from = params.get('from')
  const to = params.get('to')
  const m = params.get('m')
  let period: Period
  if (from && to && ISO.test(from) && ISO.test(to) && from <= to) period = { from, to }
  else if (m && /^\d{4}-\d{2}$/.test(m)) period = monthPeriod(m)
  else period = monthPeriod(todayKyiv().slice(0, 7))

  const setPeriod = (p: Period) => {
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

const monthName = new Intl.DateTimeFormat('uk-UA', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

/** «Листопад 2026» або «01.11.2026 – 15.11.2026». */
export function periodTitle(p: Period): string {
  const ym = periodMonth(p)
  if (ym) {
    const [y = 2026, mm = 1] = ym.split('-').map(Number)
    const t = monthName.format(new Date(Date.UTC(y, mm - 1, 1))).replace(' р.', '')
    return t.charAt(0).toUpperCase() + t.slice(1)
  }
  return `${formatDate(p.from)} – ${formatDate(p.to)}`
}
