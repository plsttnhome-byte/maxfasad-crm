import { CalendarDays, X } from 'lucide-react'
import { useState } from 'react'
import { FormField } from '@/components/shared/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  type DateRange,
  isRangeActive,
  isRangeValid,
  NO_RANGE,
  quickRanges,
} from '@/lib/calc/date-range'
import { todayKyiv } from '@/lib/format'
import { cn } from '@/lib/utils'

/** «03.11» (поточний рік) або «03.11.25». */
function shortDate(iso: string, year: string): string {
  const [y = '', m = '', d = ''] = iso.split('-')
  return y === year ? `${d}.${m}` : `${d}.${m}.${y.slice(2)}`
}

/** Підпис активного фільтра: назва швидкого періоду або межі дат. */
function rangeLabel(r: DateRange, today: string = todayKyiv()): string {
  const quick = quickRanges(today).find((q) => q.from === r.from && q.to === r.to)
  if (quick) return quick.label
  const year = today.slice(0, 4)
  if (r.from && r.to) {
    return r.from === r.to
      ? shortDate(r.from, year)
      : `${shortDate(r.from, year)}–${shortDate(r.to, year)}`
  }
  if (r.from) return `з ${shortDate(r.from, year)}`
  if (r.to) return `до ${shortDate(r.to, year)}`
  return 'Дата'
}

/**
 * Компактний фільтр за датою: кнопка «Дата» → маленьке вікно зі швидкими періодами й
 * полями «Від» / «До». Активний період видно на кнопці; «×» поруч — скинути.
 */
export function DateRangeFilter({
  value,
  onChange,
  compact = false,
}: {
  value: DateRange
  onChange: (r: DateRange) => void
  /** 36 px; без вибраного періоду — лише іконка календаря. */
  compact?: boolean
}) {
  const today = todayKyiv()
  const active = isRangeActive(value)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<DateRange>(value)
  const valid = isRangeValid(draft)
  const apply = (r: DateRange) => {
    onChange(r)
    setOpen(false)
  }

  return (
    <div className="flex shrink-0">
      <Popover
        open={open}
        onOpenChange={(o) => {
          if (o) setDraft(value)
          setOpen(o)
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            aria-label={active ? `Дата: ${rangeLabel(value, today)}. Змінити` : 'Фільтр за датою'}
            title={active ? rangeLabel(value, today) : undefined}
            className={cn(
              compact
                ? cn('h-9 max-w-36 gap-1.5 text-sm', active ? 'px-2.5' : 'w-9 px-0')
                : 'h-12 max-w-30 gap-1.5 px-3 sm:max-w-52',
              active &&
                'rounded-r-none border-foreground bg-foreground text-primary-foreground hover:bg-foreground/90 hover:text-primary-foreground',
            )}
          >
            <CalendarDays />
            {(active || !compact) && (
              <span className="truncate">{active ? rangeLabel(value, today) : 'Дата'}</span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Період" className="grid gap-3">
          <p className="text-[13px] font-semibold text-muted-foreground">Період</p>
          <div className="grid grid-cols-2 gap-2">
            {quickRanges(today).map((q) => {
              const selected = q.from === value.from && q.to === value.to
              return (
                <Button
                  key={q.key}
                  variant="outline"
                  size="sm"
                  aria-pressed={selected}
                  className={cn(
                    'h-10 px-2',
                    selected && 'border-foreground bg-foreground text-primary-foreground',
                  )}
                  onClick={() => apply({ from: q.from, to: q.to })}
                >
                  {q.label}
                </Button>
              )
            })}
          </div>
          <form
            className="grid gap-3 border-t pt-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (valid) apply(draft)
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <FormField label="Від" htmlFor="range-from">
                <Input
                  id="range-from"
                  type="date"
                  min="2020-01-01"
                  max={today}
                  className="px-2"
                  value={draft.from}
                  onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
                />
              </FormField>
              <FormField label="До" htmlFor="range-to">
                <Input
                  id="range-to"
                  type="date"
                  min="2020-01-01"
                  max={today}
                  className="px-2"
                  value={draft.to}
                  onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                />
              </FormField>
            </div>
            {!valid && (
              <p role="alert" className="text-[13px] text-destructive">
                Дата «Від» пізніша за «До».
              </p>
            )}
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!active && !isRangeActive(draft)}
                onClick={() => apply(NO_RANGE)}
              >
                Скинути
              </Button>
              <Button type="submit" size="sm" disabled={!valid}>
                Показати
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
      {active && (
        <Button
          variant="outline"
          aria-label="Скинути фільтр за датою"
          className={cn(
            compact ? 'h-9 w-8' : 'h-12 w-10',
            'rounded-l-none border-foreground border-l-primary-foreground/25 bg-foreground px-0 text-primary-foreground hover:bg-foreground/90 hover:text-primary-foreground',
          )}
          onClick={() => onChange(NO_RANGE)}
        >
          <X />
        </Button>
      )}
    </div>
  )
}
