/**
 * Фільтр за діловою датою (`YYYY-MM-DD`): межі включно, порожня межа — без обмеження.
 * Тиждень — з понеділка.
 */
export type DateRange = { from: string; to: string }

export const NO_RANGE: DateRange = { from: '', to: '' }

export type QuickRange = {
  key: 'today' | 'week' | 'month' | 'prev-month'
  label: string
} & DateRange

function parse(iso: string): Date {
  const [y = 2026, m = 1, d = 1] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** Швидкі періоди відносно сьогоднішньої дати (за Києвом). */
export function quickRanges(today: string): QuickRange[] {
  const t = parse(today)
  const y = t.getUTCFullYear()
  const m = t.getUTCMonth()
  const sinceMonday = (t.getUTCDay() + 6) % 7
  return [
    { key: 'today', label: 'Сьогодні', from: today, to: today },
    {
      key: 'week',
      label: 'Цей тиждень',
      from: iso(Date.UTC(y, m, t.getUTCDate() - sinceMonday)),
      to: today,
    },
    { key: 'month', label: 'Цей місяць', from: iso(Date.UTC(y, m, 1)), to: today },
    {
      key: 'prev-month',
      label: 'Минулий місяць',
      from: iso(Date.UTC(y, m - 1, 1)),
      to: iso(Date.UTC(y, m, 0)),
    },
  ]
}

export function isRangeActive(r: DateRange): boolean {
  return Boolean(r.from || r.to)
}

/** Межі в правильному порядку (або одна з них порожня). */
export function isRangeValid(r: DateRange): boolean {
  return !r.from || !r.to || r.from <= r.to
}

export function inRange(date: string | null | undefined, r: DateRange): boolean {
  if (!isRangeActive(r)) return true
  if (!date) return false
  return (!r.from || date >= r.from) && (!r.to || date <= r.to)
}
