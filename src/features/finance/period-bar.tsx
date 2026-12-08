import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { FormField } from '@/components/shared/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { monthPeriod, type Period, periodMonth, shiftMonth } from '@/lib/calc/finance'
import { todayKyiv } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  FIRST_MONTH,
  FIRST_YEAR,
  type PeriodKind,
  periodKind,
  periodTitle,
  periodYear,
  recentMonths,
  yearPeriod,
} from './period'

const MONTHS = ['Січ', 'Лют', 'Бер', 'Кві', 'Тра', 'Чер', 'Лип', 'Сер', 'Вер', 'Жов', 'Лис', 'Гру']

const KINDS: { value: PeriodKind; label: string }[] = [
  { value: 'month', label: 'Місяць' },
  { value: 'year', label: 'Рік' },
  { value: 'custom', label: 'Період' },
]

/**
 * Вибір періоду одним рядком: ‹ Листопад 2026 ▾ ›. З чим порівнюємо, пишуть самі картки («ніж у жовтні»).
 * Натиск на назву — вікно «Місяць · Рік · Період»: сітка місяців (без гортання по одному),
 * роки, готові періоди й поля «з – по».
 */
export function PeriodBar({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  const today = todayKyiv()
  const thisMonth = today.slice(0, 7)
  const thisYear = Number(today.slice(0, 4))
  const kind = periodKind(period)
  const ym = periodMonth(period)
  const year = periodYear(period)

  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<PeriodKind>(kind)
  const [gridYear, setGridYear] = useState(Number(period.from.slice(0, 4)))
  const [draft, setDraft] = useState<Period>(period)
  const apply = (p: Period) => {
    onChange(p)
    setOpen(false)
  }

  // ‹ › — сусідній місяць або рік; у довільному періоді стрілок немає
  const step = (n: number): Period | null => {
    if (ym) {
      const next = shiftMonth(ym, n)
      return next <= thisMonth && next >= FIRST_MONTH ? monthPeriod(next) : null
    }
    if (year !== null)
      return year + n <= thisYear && year + n >= FIRST_YEAR ? yearPeriod(year + n) : null
    return null
  }
  const prev = step(-1)
  const next = step(1)

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex items-center rounded-xl border bg-card shadow-xs">
        {kind !== 'custom' && (
          <Button
            variant="ghost"
            size="icon"
            className="size-10 rounded-r-none"
            aria-label={kind === 'month' ? 'Попередній місяць' : 'Попередній рік'}
            disabled={!prev}
            onClick={() => prev && onChange(prev)}
          >
            <ChevronLeft />
          </Button>
        )}
        <Popover
          open={open}
          onOpenChange={(o) => {
            if (o) {
              setTab(kind)
              setGridYear(Number(period.from.slice(0, 4)))
              setDraft(period)
            }
            setOpen(o)
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Період: ${periodTitle(period)}. Змінити`}
              className={cn(
                'flex h-10 min-w-0 items-center gap-1.5 px-2 font-display text-[15px] font-semibold hover:bg-muted/60',
                kind === 'custom' && 'rounded-xl px-3',
              )}
            >
              {kind === 'custom' && <CalendarDays className="size-4 shrink-0" />}
              <span className="truncate">{periodTitle(period)}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent aria-label="Вибір періоду" align="start" className="grid w-80 gap-3">
            <div
              role="tablist"
              aria-label="Тип періоду"
              className="grid grid-cols-3 rounded-lg bg-muted p-1"
            >
              {KINDS.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  role="tab"
                  aria-selected={tab === k.value}
                  onClick={() => setTab(k.value)}
                  className={cn(
                    'h-8 rounded-md text-sm font-semibold transition-colors',
                    tab === k.value
                      ? 'bg-card shadow-sm ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {k.label}
                </button>
              ))}
            </div>

            {tab === 'month' && (
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9"
                    aria-label="Попередній рік"
                    disabled={gridYear <= FIRST_YEAR}
                    onClick={() => setGridYear(gridYear - 1)}
                  >
                    <ChevronLeft />
                  </Button>
                  <span className="font-display text-[15px] font-semibold">{gridYear}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9"
                    aria-label="Наступний рік"
                    disabled={gridYear >= thisYear}
                    onClick={() => setGridYear(gridYear + 1)}
                  >
                    <ChevronRight />
                  </Button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {MONTHS.map((label, i) => {
                    const m = `${gridYear}-${String(i + 1).padStart(2, '0')}`
                    const selected = m === ym
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={m > thisMonth}
                        aria-pressed={selected}
                        aria-label={`${label} ${gridYear}`}
                        onClick={() => apply(monthPeriod(m))}
                        className={cn(
                          'h-10 rounded-lg text-sm font-semibold transition-colors disabled:opacity-35',
                          selected ? 'bg-foreground text-primary-foreground' : 'hover:bg-muted',
                          m === thisMonth && !selected && 'ring-1 ring-border',
                        )}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {tab === 'year' && (
              <div className="grid grid-cols-3 gap-1.5">
                {Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => thisYear - i).map(
                  (y) => (
                    <button
                      key={y}
                      type="button"
                      aria-pressed={y === year}
                      onClick={() => apply(yearPeriod(y))}
                      className={cn(
                        'h-10 rounded-lg text-sm font-semibold transition-colors',
                        y === year ? 'bg-foreground text-primary-foreground' : 'hover:bg-muted',
                      )}
                    >
                      {y}
                    </button>
                  ),
                )}
              </div>
            )}

            {tab === 'custom' && (
              <div className="grid gap-3">
                <div className="grid grid-cols-3 gap-1.5">
                  {[3, 6, 12].map((n) => (
                    <Button
                      key={n}
                      variant="outline"
                      size="sm"
                      className="h-10 px-1"
                      onClick={() => apply(recentMonths(today, n))}
                    >
                      {n} міс.
                    </Button>
                  ))}
                </div>
                <form
                  className="grid gap-3 border-t pt-3"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (draft.from && draft.to && draft.from <= draft.to) apply(draft)
                  }}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <FormField label="З" htmlFor="period-from">
                      <Input
                        id="period-from"
                        type="date"
                        min="2020-01-01"
                        max={today}
                        className="px-2"
                        value={draft.from}
                        onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
                      />
                    </FormField>
                    <FormField label="По" htmlFor="period-to">
                      <Input
                        id="period-to"
                        type="date"
                        min="2020-01-01"
                        max={today}
                        className="px-2"
                        value={draft.to}
                        onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                      />
                    </FormField>
                  </div>
                  {draft.from && draft.to && draft.from > draft.to && (
                    <p role="alert" className="text-[13px] text-destructive">
                      Дата «З» пізніша за «По».
                    </p>
                  )}
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!draft.from || !draft.to || draft.from > draft.to}
                  >
                    Показати
                  </Button>
                </form>
              </div>
            )}
          </PopoverContent>
        </Popover>
        {kind !== 'custom' && (
          <Button
            variant="ghost"
            size="icon"
            className="size-10 rounded-l-none"
            aria-label={kind === 'month' ? 'Наступний місяць' : 'Наступний рік'}
            disabled={!next}
            onClick={() => next && onChange(next)}
          >
            <ChevronRight />
          </Button>
        )}
      </div>
    </div>
  )
}
