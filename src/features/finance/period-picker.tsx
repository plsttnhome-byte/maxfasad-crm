import { CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { FormField } from '@/components/shared/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { monthPeriod, type Period, periodMonth, shiftMonth } from '@/lib/calc/finance'
import { todayKyiv } from '@/lib/format'
import { periodTitle } from './period'

/** Перемикач періоду: ‹ місяць › або довільний діапазон дат. */
export function PeriodPicker({
  period,
  onChange,
}: {
  period: Period
  onChange: (p: Period) => void
}) {
  const ym = periodMonth(period)
  const [custom, setCustom] = useState(!ym)
  const [from, setFrom] = useState(period.from)
  const [to, setTo] = useState(period.to)
  const today = todayKyiv()
  const nextMonth = ym ? shiftMonth(ym, 1) : null
  const canNext = nextMonth !== null && monthPeriod(nextMonth).from <= today

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {ym && !custom ? (
          <>
            <Button
              variant="outline"
              size="icon"
              aria-label="Попередній місяць"
              onClick={() => onChange(monthPeriod(shiftMonth(ym, -1)))}
            >
              <ChevronLeft />
            </Button>
            <span className="min-w-36 text-center font-display text-lg font-semibold">
              {periodTitle(period)}
            </span>
            <Button
              variant="outline"
              size="icon"
              aria-label="Наступний місяць"
              disabled={!canNext}
              onClick={() => nextMonth && onChange(monthPeriod(nextMonth))}
            >
              <ChevronRight />
            </Button>
          </>
        ) : (
          <span className="font-display text-lg font-semibold">{periodTitle(period)}</span>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          aria-pressed={custom}
          onClick={() => {
            if (custom) {
              setCustom(false)
              onChange(monthPeriod((ym ?? period.to).slice(0, 7)))
            } else {
              setFrom(period.from)
              setTo(period.to)
              setCustom(true)
            }
          }}
        >
          <CalendarRange /> {custom ? 'По місяцях' : 'Довільний період'}
        </Button>
      </div>
      {custom && (
        <form
          className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault()
            if (from && to && from <= to) onChange({ from, to })
          }}
        >
          <FormField label="З" htmlFor="period-from">
            <Input
              id="period-from"
              type="date"
              min="2020-01-01"
              max={today}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </FormField>
          <FormField label="По" htmlFor="period-to">
            <Input
              id="period-to"
              type="date"
              min="2020-01-01"
              max={today}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </FormField>
          <Button
            type="submit"
            className="col-span-2 sm:col-span-1"
            disabled={!from || !to || from > to}
          >
            Показати
          </Button>
        </form>
      )}
    </div>
  )
}
