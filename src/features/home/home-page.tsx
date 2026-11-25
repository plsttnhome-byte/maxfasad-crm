import { House } from 'lucide-react'
import { useOutletContext } from 'react-router'
import { CURRENT_STAGE, type LayoutContext, QUICK_ACTIONS } from '@/app/nav'
import { EmptyState, PageHeader } from '@/components/shared/page'

const monthTitle = () => {
  const text = new Intl.DateTimeFormat('uk-UA', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Kyiv',
  }).format(new Date())
  return text.charAt(0).toUpperCase() + text.slice(1).replace(' р.', '')
}

/**
 * Головна. Повний вміст (місяць, об'єкти, нагадування, останні операції) — етап 8.
 * На комп'ютері — компактний блок швидких дій; на телефоні вони лише в кнопці [+].
 */
export function HomePage() {
  const { openQuickAction } = useOutletContext<LayoutContext>()
  return (
    <div className="grid gap-5">
      <PageHeader eyebrow={monthTitle()} title="Головна" />
      <section aria-label="Швидкі дії" className="hidden gap-2 md:grid md:grid-cols-5">
        {QUICK_ACTIONS.map(({ key, label, icon: Icon, stage }) => (
          <button
            key={key}
            type="button"
            disabled={stage > CURRENT_STAGE}
            onClick={() => openQuickAction(key)}
            title={stage > CURRENT_STAGE ? `З'явиться на етапі ${stage}` : undefined}
            className="flex min-h-12 items-center gap-2.5 rounded-lg border bg-card px-3 py-2 text-left text-sm leading-tight font-semibold hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Icon className="size-[18px] shrink-0 text-ochre-ink" />
            <span>{label}</span>
          </button>
        ))}
      </section>
      <EmptyState icon={House} title="Повна Головна з'явиться на етапі 8">
        <ul className="list-disc space-y-1 pl-5">
          <li>Цей місяць: надійшло, витрачено, прибуток бізнесу</li>
          <li>Активні об'єкти з прогресом оплати й очікуваним прибутком</li>
          <li>Нагадування та останні операції</li>
        </ul>
      </EmptyState>
    </div>
  )
}
