import { ChevronLeft, CircleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import type { BackLink } from '@/lib/back'
import { cn } from '@/lib/utils'

/** Заголовок сторінки: «назад», надзаголовок, заголовок Unbounded, дії праворуч. */
export function PageHeader({
  title,
  eyebrow,
  description,
  back,
  actions,
  inlineActions = false,
  titleAction,
  className,
}: {
  title: string
  eyebrow?: string
  description?: ReactNode
  /** `onClick` — повернення історією (див. `useBack`); `to` лишається адресою посилання. */
  back?: BackLink
  actions?: ReactNode
  /** Дії завжди праворуч від заголовка (невелика кнопка-іконка), без переносу під нього. */
  inlineActions?: boolean
  /** Невелика дія одразу після заголовка (напр. «Змінити»), а не на іншому краї сторінки. */
  titleAction?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('mb-5 grid gap-1.5 md:mb-6', className)}>
      {back && (
        <Link
          to={back.to}
          onClick={
            back.onClick
              ? (e) => {
                  // Ctrl/Cmd/Shift-клік чи не ліва кнопка — браузер відкриває адресу посилання сам
                  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return
                  e.preventDefault()
                  back.onClick?.()
                }
              : undefined
          }
          className="-ml-1.5 inline-flex h-9 w-fit max-w-full min-w-0 items-center gap-0.5 rounded-md pr-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-[18px] shrink-0" />
          <span className="truncate">{back.label}</span>
        </Link>
      )}
      {/* flex-wrap: на дуже вузькому екрані дії переходять під заголовок, а не розширюють сторінку */}
      <div
        className={cn(
          inlineActions
            ? 'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3'
            : 'flex flex-wrap items-end justify-between gap-x-3 gap-y-2',
        )}
      >
        <div className="grid min-w-0 gap-0.5">
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          {titleAction ? (
            <div className="flex items-start gap-1">
              <h1 className="min-w-0 font-display text-[22px] leading-tight font-semibold [overflow-wrap:anywhere] md:text-[28px]">
                {title}
              </h1>
              <span className="-my-2 shrink-0 md:-my-1">{titleAction}</span>
            </div>
          ) : (
            <h1 className="font-display text-[22px] leading-tight font-semibold md:text-[28px]">
              {title}
            </h1>
          )}
        </div>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </div>
      {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
    </header>
  )
}

/** Повноекранне завантаження. */
export function FullScreenLoader({ text = 'Завантаження…' }: { text?: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center gap-3 p-4 text-sm text-muted-foreground">
      <span className="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
      {text}
    </div>
  )
}

/** Порожній стан: що тут буде і (за потреби) дія. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: LucideIcon
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'grid justify-items-start gap-2 rounded-xl border border-dashed border-input bg-card/60 p-5',
        className,
      )}
    >
      {Icon && (
        <span className="mb-1 grid size-11 place-items-center rounded-lg bg-ochre-soft text-ochre-ink">
          <Icon className="size-5" />
        </span>
      )}
      <p className="font-semibold">{title}</p>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}

/** Помилка з поясненням і повтором. */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-negative/25 bg-negative-soft p-4 text-sm"
    >
      <CircleAlert className="size-5 shrink-0 text-negative" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Спробувати ще раз
        </Button>
      )}
    </div>
  )
}

/** Сірі заготовки рядків під час завантаження списку. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid gap-px overflow-hidden rounded-xl border bg-border" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-14 items-center gap-3 bg-card px-4">
          <span className="h-3.5 w-2/5 animate-pulse rounded bg-muted" />
          <span className="ml-auto h-3.5 w-16 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  )
}

/** Розділ, який з'явиться на наступному етапі. */
export function StagePlaceholder({
  title,
  stage,
  icon,
  items,
}: {
  title: string
  stage: number
  icon?: LucideIcon
  items: string[]
}) {
  return (
    <div>
      <PageHeader title={title} />
      <EmptyState icon={icon} title={`Розділ з'явиться на етапі ${stage}`}>
        <ul className="list-disc space-y-1 pl-5">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </EmptyState>
    </div>
  )
}
