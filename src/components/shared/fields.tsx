import { Search, X } from 'lucide-react'
import { forwardRef, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

const control =
  'w-full min-w-0 rounded-lg border border-input bg-card px-3.5 text-base outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15 disabled:opacity-60 aria-invalid:border-destructive'

/** Підпис + поле + помилка/підказка — однаково в усіх формах. */
export function FormField({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string
  htmlFor: string
  error?: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('grid min-w-0 gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-semibold text-muted-foreground">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

export const TextArea = forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'>>(
  function TextArea({ className, rows = 3, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        rows={rows}
        className={cn(control, 'min-h-24 py-3', className)}
        {...props}
      />
    )
  },
)

/** Нативний список вибору: на телефоні відкриває системний вибір. */
export const NativeSelect = forwardRef<HTMLSelectElement, React.ComponentProps<'select'>>(
  function NativeSelect({ className, children, ...props }, ref) {
    return (
      <select
        ref={ref}
        className={cn(control, 'h-12 appearance-none bg-card pr-9', className)}
        {...props}
      >
        {children}
      </select>
    )
  },
)

/** Пошук над списком. */
export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  compact = false,
  autoFocus,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label: string
  /** 36 px — у заголовку блоку (напр. історія товару). */
  compact?: boolean
  autoFocus?: boolean
}) {
  return (
    <div className="relative">
      <Search
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground',
          compact ? 'left-2.5 size-4' : 'left-3.5 size-[18px]',
        )}
      />
      <input
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
        className={cn(
          control,
          '[&::-webkit-search-cancel-button]:hidden',
          // шрифт поля — не менше 16 px: інакше iPhone збільшує сторінку, коли поле отримує фокус
          compact ? 'h-9 pr-8 pl-8 text-base' : 'h-12 pr-10 pl-10',
        )}
      />
      {value && (
        <button
          type="button"
          aria-label="Очистити пошук"
          onClick={() => onChange('')}
          className={cn(
            'absolute top-1/2 grid -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:text-foreground',
            compact ? 'right-0.5 size-8' : 'right-1.5 size-9',
          )}
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  )
}

/** Перемикач фільтрів-вкладок (Активні / Архів …). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { value: T; label: string; count?: number }[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex [scrollbar-width:none] gap-1.5 overflow-x-auto pb-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-10 shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors',
            o.value === value
              ? 'border-foreground bg-foreground text-primary-foreground'
              : 'bg-card text-foreground hover:bg-muted',
          )}
        >
          {o.label}
          {o.count !== undefined && <span className="ml-1.5 opacity-60">{o.count}</span>}
        </button>
      ))}
    </div>
  )
}

/**
 * Розділи сторінки (Товари / Історія) — один суцільний перемикач, щоб не
 * плутати з фільтрами-«пігулками» (`Segmented`) усередині розділу.
 */
export function PageTabs<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="grid w-full auto-cols-fr grid-flow-col gap-1 rounded-xl bg-muted p-1 md:w-fit md:min-w-96"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-10 min-w-0 truncate rounded-lg px-2 text-sm font-semibold transition-colors',
            o.value === value
              ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
