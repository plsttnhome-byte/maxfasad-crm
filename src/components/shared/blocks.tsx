import { ChevronRight, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'

/** Біла картка-розділ із заголовком, підсумком і посиланням праворуч. */
export function Section({
  title,
  trailing,
  link,
  children,
  className,
  flush = false,
}: {
  title?: string
  trailing?: ReactNode
  link?: { to: string; label: string }
  children: ReactNode
  className?: string
  /** Без внутрішніх відступів — для списків рядків. */
  flush?: boolean
}) {
  return (
    <section className={cn('min-w-0 rounded-xl border bg-card', !flush && 'p-4', className)}>
      {(title || trailing || link) && (
        <header
          className={cn('mb-2.5 flex items-center gap-3', flush && 'mb-0 px-4 pt-3.5 pb-1.5')}
        >
          {title && <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>}
          <div className="ml-auto flex items-center gap-3 text-sm">
            {trailing}
            {link && (
              <Link to={link.to} className="font-semibold text-foreground hover:underline">
                {link.label} ›
              </Link>
            )}
          </div>
        </header>
      )}
      {children}
    </section>
  )
}

/** Рядок списку: іконка, назва, підпис, значення праворуч. Посилання або кнопка — за потреби. */
export function ListRow({
  icon: Icon,
  title,
  subtitle,
  trailing,
  to,
  state,
  onClick,
  chevron,
  className,
  muted,
  iconDesktopOnly,
}: {
  icon?: LucideIcon
  title: ReactNode
  subtitle?: ReactNode
  trailing?: ReactNode
  to?: string
  /** Стан переходу (наприклад, `backState` для «Назад»). */
  state?: unknown
  onClick?: () => void
  chevron?: boolean
  className?: string
  muted?: boolean
  /** Однакова в усіх рядках іконка — лише на комп'ютері: на телефоні місце потрібне назві. */
  iconDesktopOnly?: boolean
}) {
  const inner = (
    <>
      {Icon && (
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-foreground',
            iconDesktopOnly && 'max-md:hidden',
          )}
        >
          <Icon className="size-5" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            // назва — до 2 рядків (адреси, назви товарів на телефоні), далі «…»
            'line-clamp-2 text-[15px] font-semibold break-words',
            muted && 'font-medium text-muted-foreground',
          )}
        >
          {title}
        </span>
        {subtitle && (
          <span className="block truncate text-[13px] text-muted-foreground">{subtitle}</span>
        )}
      </span>
      {trailing && <span className="shrink-0 text-right">{trailing}</span>}
      {chevron && <ChevronRight className="size-[18px] shrink-0 text-muted-foreground" />}
    </>
  )
  const base = cn('flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left', className)
  if (to) {
    return (
      <Link to={to} state={state} className={cn(base, 'transition-colors hover:bg-muted/60')}>
        {inner}
      </Link>
    )
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(base, 'transition-colors hover:bg-muted/60')}
      >
        {inner}
      </button>
    )
  }
  return <div className={base}>{inner}</div>
}

/** Список рядків у картці з розділювачами. */
export function RowList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 divide-y overflow-hidden rounded-xl border bg-card', className)}>
      {children}
    </div>
  )
}

type PillTone = 'neutral' | 'info' | 'positive' | 'warning' | 'muted'
const PILL: Record<PillTone, string> = {
  neutral: 'bg-muted text-foreground',
  info: 'bg-info-soft text-info',
  positive: 'bg-positive-soft text-positive',
  warning: 'bg-ochre-soft text-ochre-ink',
  muted: 'bg-muted text-muted-foreground line-through',
}

/** Позначка статусу (об'єкт, операція). */
export function StatusPill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: PillTone
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap',
        PILL[tone],
      )}
    >
      {children}
    </span>
  )
}

/** Прогрес (оплата). `value` 0…1. */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  const v = Math.min(1, Math.max(0, value))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      className="h-2 overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full rounded-full bg-foreground" style={{ width: `${v * 100}%` }} />
    </div>
  )
}

/** Показник: підпис, значення, зміна. */
export function Kpi({
  label,
  value,
  hint,
  className,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('grid gap-0.5', className)}>
      <span className="text-[13px] text-muted-foreground">{label}</span>
      {value}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  )
}

/**
 * Рядок довідки «назва — значення» (усередині `<dl>`): підпис ліворуч приглушений, значення
 * праворуч. Порожнє значення — короткий приглушений текст замість самотнього «—».
 */
export function DetailRow({
  label,
  value,
  empty = 'Не вказано',
}: {
  label: string
  value: ReactNode | null
  empty?: string
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 py-2">
      <dt className="min-w-0 text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'shrink-0 text-right',
          value === null ? 'text-[13px] text-muted-foreground' : 'num font-semibold',
        )}
      >
        {value ?? empty}
      </dd>
    </div>
  )
}

/** Фірмовий знак: три шари, середній — вохра. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-7 shrink-0 grid-rows-3 gap-[2px] rounded-[8px] bg-foreground p-[6px]',
        className,
      )}
    >
      <i className="rounded-[1px] bg-white" />
      <i className="rounded-[1px] bg-ochre" />
      <i className="rounded-[1px] bg-white" />
    </span>
  )
}

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2 font-display text-base font-semibold', className)}>
      <BrandMark />
      MaxFasad
    </span>
  )
}
