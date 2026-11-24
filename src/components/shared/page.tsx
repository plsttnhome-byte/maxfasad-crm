import { ChevronLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

/** Заголовок сторінки з необов'язковим посиланням «назад» і діями праворуч. */
export function PageHeader({
  title,
  back,
  actions,
}: {
  title: string
  back?: { to: string; label: string }
  actions?: ReactNode
}) {
  return (
    <header className="mb-4 space-y-1">
      {back && (
        <Link
          to={back.to}
          className="-ml-1 inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {back.label}
        </Link>
      )}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        {actions}
      </div>
    </header>
  )
}

/** Повноекранний індикатор завантаження. */
export function FullScreenLoader({ text = 'Завантаження…' }: { text?: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4 text-sm text-muted-foreground">
      {text}
    </div>
  )
}

/** Заглушка розділу, який з'явиться на наступному етапі. */
export function StagePlaceholder({
  title,
  stage,
  items,
}: {
  title: string
  stage: number
  items: string[]
}) {
  return (
    <div>
      <PageHeader title={title} />
      <div className="rounded-xl border border-dashed p-4 text-sm">
        <p className="font-medium">Розділ з'явиться на етапі {stage}.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}
