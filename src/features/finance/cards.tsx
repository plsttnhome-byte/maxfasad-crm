import { ChevronRight, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Money } from '@/components/shared/money'
import { cn } from '@/lib/utils'

/*
 * Візуальна система «Фінансів»:
 *   Panel      — біла картка блоку: заголовок зі значком, тіло.
 *   Hero       — головна сума блоку: підпис, велика сума, плашки.
 *   RowGroup   — група рядків: підпис великими літерами + м'який сірий блок, рядки розділені
 *                тонкими білими лініями (без рамки навколо кожного рядка).
 *   ReportRow  — рядок: значок-тон (+ зелений, − червоний, нейтральний сірий), назва й підпис,
 *                сума праворуч, «›». Натиск — затемнення рядка.
 *   TotalRow   — підсумок під групами, відділений лінією.
 */

export type Tone = 'positive' | 'negative' | 'out' | 'neutral'

const CHIP: Record<Tone, string> = {
  positive: 'bg-positive-soft text-positive',
  negative: 'bg-negative-soft text-negative',
  out: 'bg-ochre-soft text-ochre-ink',
  neutral: 'bg-card text-foreground ring-1 ring-border',
}

/** Квадратний значок із тоном. */
export function IconChip({
  icon: Icon,
  tone = 'neutral',
  size = 'md',
}: {
  icon: LucideIcon
  tone?: Tone
  size?: 'sm' | 'md' | 'lg'
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-xl',
        size === 'lg'
          ? 'size-10'
          : size === 'sm'
            ? 'size-7 rounded-lg sm:size-8'
            : 'size-8 sm:size-9',
        CHIP[tone],
      )}
    >
      <Icon
        className={size === 'lg' ? 'size-5' : size === 'sm' ? 'size-4' : 'size-4 sm:size-[18px]'}
      />
    </span>
  )
}

/** Картка блоку фінансів: заголовок зі значком і підписом, тіло. */
export function Panel({
  title,
  subtitle,
  icon,
  label,
  children,
  className,
}: {
  title: string
  subtitle?: ReactNode
  icon?: LucideIcon
  /** Мітка для доступності (region). */
  label?: string
  children: ReactNode
  className?: string
}) {
  const Icon = icon
  return (
    <section
      aria-label={label ?? title}
      className={cn('flex min-w-0 flex-col rounded-2xl border bg-card shadow-sm', className)}
    >
      <header className="flex items-center gap-2 px-3.5 pt-4 sm:px-5">
        {Icon && <Icon className="size-[18px] shrink-0 text-muted-foreground" aria-hidden />}
        <h2 className="text-base font-semibold">{title}</h2>
        {subtitle && (
          <span className="ml-auto text-right text-xs text-muted-foreground">{subtitle}</span>
        )}
      </header>
      <div className="flex flex-1 flex-col px-3.5 pt-3 pb-4 sm:px-5 sm:pb-5">{children}</div>
    </section>
  )
}

/** Головна сума блоку: підпис, велика сума, плашки й речення під нею. */
export function Hero({
  label,
  children,
  extra,
}: {
  label: ReactNode
  children: ReactNode
  extra?: ReactNode
}) {
  return (
    <div className="grid gap-1.5 pb-1">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">{children}</div>
      {extra}
    </div>
  )
}

/** Плашка-значення: «маржа 50,0 %». */
export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold',
        className,
      )}
    >
      {children}
    </span>
  )
}

/** Група рядків: підпис і м'який сірий блок; рядки розділені тонкими лініями. */
export function RowGroup({
  title,
  children,
  className,
}: {
  title?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('mt-4 grid gap-2', className)}>
      {title && <p className="px-1 text-sm font-semibold text-muted-foreground">{title}</p>}
      <div className="divide-y-[7px] divide-card overflow-hidden rounded-xl bg-muted/55">
        {children}
      </div>
    </div>
  )
}

/** Порожній рядок групи («Надходжень не було»). */
export function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-2.5 py-3.5 text-sm text-muted-foreground">{children}</p>
}

/**
 * Рядок звіту в групі: значок-тон, назва й підпис, сума праворуч, «›» — відкриває свою
 * деталізацію. `bar` — частка 0…1 (тонка смужка під назвою).
 */
export function ReportRow({
  icon,
  chip = 'neutral',
  label,
  hint,
  value,
  sign = 'auto',
  tone = 'neutral',
  onClick,
  bar,
  barClassName,
}: {
  icon?: LucideIcon
  chip?: Tone
  label: ReactNode
  hint?: ReactNode
  value: number
  sign?: 'auto' | 'always' | 'never'
  tone?: 'auto' | 'neutral' | 'negative'
  onClick?: () => void
  bar?: number
  barClassName?: string
}) {
  // назва й сума — в одному рядку; підпис і смужка — на всю ширину під ними (вузький екран)
  const inner = (
    <>
      {icon && <IconChip icon={icon} tone={chip} />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-[15px] leading-[21px] font-medium break-words">
            {label}
          </span>
          <Money value={value} sign={sign} tone={tone} size="sm" className="shrink-0 text-[15px]" />
          {onClick ? (
            <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground" />
          ) : (
            <span className="-mr-1 w-4 shrink-0" aria-hidden />
          )}
        </span>
        {hint && (
          <span className="mt-1 block pr-4 text-[13px] leading-[18px] break-words text-muted-foreground">
            {hint}
          </span>
        )}
        {bar !== undefined && (
          <span className="mt-2 mr-5 block h-1 overflow-hidden rounded-full bg-card" aria-hidden>
            <span
              className={cn('block h-full rounded-full', barClassName)}
              style={{ width: `${bar > 0 ? Math.max(2, Math.min(1, bar) * 100) : 0}%` }}
            />
          </span>
        )}
      </span>
    </>
  )
  const base = 'flex min-h-16 w-full items-center gap-2.5 px-2.5 py-3.5 text-left'
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        base,
        'transition-colors outline-none hover:bg-muted focus-visible:bg-muted active:bg-input/60',
      )}
    >
      {inner}
    </button>
  ) : (
    <div className={base}>{inner}</div>
  )
}

/** Підсумок під групами: «= Прибуток бізнесу … 30 000 грн», відділений лінією. */
export function TotalRow({
  label,
  value,
  tone = 'neutral',
  sign = 'auto',
  extra,
  className,
}: {
  label: string
  value: number
  tone?: 'auto' | 'neutral'
  sign?: 'auto' | 'always'
  extra?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn('mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3.5', className)}
    >
      <span className="min-w-0 flex-[1_1_0%] text-sm font-semibold">
        <span className="text-muted-foreground">= </span>
        {label}
      </span>
      {extra}
      <Money
        value={value}
        tone={tone}
        sign={sign}
        size="md"
        className="ml-auto shrink-0 text-lg whitespace-nowrap"
      />
    </div>
  )
}
