import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Скільки записів історії показувати за раз. */
const STEP = 10

/**
 * Єдиний принцип для довгих історій: спершу 10 останніх, «Показати ще» додає наступні 10
 * (попередні лишаються), коли записи закінчились — кнопки немає; «Показати менше» прибирає останні
 * 10 (не менше перших 10; пошук і фільтри не скидає). Пошук і фільтри застосовує
 * батьківський компонент до ВСІЄЇ історії ще до цього; тут лише ділиться показ на порції.
 * `resetKey` — опис фільтрів: коли він змінюється, показ починається знову з перших 10.
 */
function usePortion(resetKey: string, initialCount = STEP): [number, () => void, () => void] {
  // initialCount — лише для першого показу (повернення до того самого місця списку)
  const [state, setState] = useState(() => ({ key: resetKey, count: Math.max(STEP, initialCount) }))
  // фільтри змінились — запам'ятати новий ключ одразу (інакше повернення до попереднього пошуку
  // повернуло б і стару кількість показаних)
  if (state.key !== resetKey) setState({ key: resetKey, count: STEP })
  const count = state.key === resetKey ? state.count : STEP
  return [
    count,
    () => setState({ key: resetKey, count: count + STEP }),
    () => setState({ key: resetKey, count: Math.max(STEP, count - STEP) }),
  ]
}

/**
 * «Показати ще» / «Показати менше» + «Показано 20 з 34». «Ще» — поки є непоказані; «Менше» — коли
 * показано більше за перші 10. Обидві не потрібні — рядка немає.
 */
function ShowMore({
  shown,
  total,
  onMore,
  onLess,
  inset,
}: {
  shown: number
  total: number
  onMore: () => void
  onLess: () => void
  inset: boolean
}) {
  const more = shown < total
  const less = shown > STEP
  if (!more && !less) return null
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2',
        inset && 'border-t px-4 py-2',
      )}
    >
      <span className="flex flex-wrap gap-2">
        {more && (
          <Button variant="outline" size="sm" onClick={onMore}>
            Показати ще
          </Button>
        )}
        {less && (
          <Button variant="ghost" size="sm" onClick={onLess}>
            Показати менше
          </Button>
        )}
      </span>
      <span className="text-xs text-muted-foreground">
        Показано {shown} з {total}
      </span>
    </div>
  )
}

/**
 * Активні записи історії порціями по 10. `children` малює рядки (у своєму контейнері);
 * `empty` — коли записів немає зовсім. `inset` — усередині картки-розділу (відступи й лінія).
 */
export function PagedRows<T>({
  rows,
  resetKey,
  children,
  empty,
  inset = false,
  initialCount,
}: {
  rows: readonly T[]
  resetKey: string
  children: (rows: readonly T[]) => ReactNode
  empty?: ReactNode
  inset?: boolean
  /** Скільки рядків показати одразу (кратне 10), напр. при поверненні до відкритого списку. */
  initialCount?: number
}) {
  const [count, more, less] = usePortion(resetKey, initialCount)
  if (rows.length === 0) return <>{empty}</>
  const shown = rows.slice(0, count)
  return (
    <>
      {children(shown)}
      <ShowMore
        shown={shown.length}
        total={rows.length}
        onMore={more}
        onLess={less}
        inset={inset}
      />
    </>
  )
}

/**
 * Нижній блок «Скасовані операції (N)»: окремо від активних, згорнутий за замовчуванням, усередині —
 * від нових до старих порціями по 10. Скасованих немає — блоку немає. Рядки відкривають ту саму
 * картку запису (зі скасованим записом у ній нічого не змінити й не скасувати повторно).
 */
export function CancelledBlock<T>({
  rows,
  resetKey,
  children,
  inset = false,
  open: openProp,
  onOpenChange,
}: {
  rows: readonly T[]
  resetKey: string
  children: (rows: readonly T[]) => ReactNode
  inset?: boolean
  /** Розгорнуто ззовні (напр. CSV у Фінансах бере скасовані, лише коли блок розгорнуто). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = (v: boolean) => (onOpenChange ?? setOwnOpen)(v)
  if (rows.length === 0) return null
  return (
    <section
      aria-label="Скасовані операції"
      className={cn('min-w-0', inset ? 'border-t' : 'overflow-hidden rounded-xl border bg-card')}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted/60"
      >
        Скасовані операції ({rows.length})
        <ChevronDown
          aria-hidden
          className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <div className="border-t">
          <PagedRows rows={rows} resetKey={resetKey} inset>
            {children}
          </PagedRows>
        </div>
      )}
    </section>
  )
}
