import { useLocation, useNavigate } from 'react-router'
import type { DetailFilter } from '@/lib/calc/finance'
import { backState } from '@/lib/back'
import type { GroupBy } from './drill'

/** Що відкрила деталізація: фільтр рядків і як її показати (те саме, що приймає `openDrill`). */
export type DrillOpts = {
  title: string
  hint?: string
  signed?: boolean
  by?: GroupBy | GroupBy[]
  noShares?: boolean
}
export type DrillSpec = { filter: DetailFilter; opts: DrillOpts }

/**
 * Де був користувач у «Фінансах», коли перейшов у картку об'єкта: відкрите вікно («Закінчені
 * об'єкти» або деталізація з групою), скільки рядків було показано й на якому рядку він натиснув.
 * Зберігається в стані цього запису історії; «‹ Фінанси» (крок назад) відкриває те саме місце.
 */
export type FinanceReturn =
  | { kind: 'works'; count: number; focus: string }
  | (DrillSpec & { kind: 'drill'; groupKey: string | null; count: number; focus: string })

export function readFinanceReturn(state: unknown): FinanceReturn | null {
  const r = (state as { financeReturn?: FinanceReturn } | null)?.financeReturn
  return r && (r.kind === 'works' || r.kind === 'drill') ? r : null
}

/** Скільки рядків показати, щоб рядок з цим номером (від 0) був у списку: порції по 10 (для
 * повернення — не менше, ніж було розгорнуто). */
export const portionFor = (index: number) => Math.max(1, Math.ceil((index + 1) / 10)) * 10

/**
 * Перехід з «Фінансів» у картку об'єкта із запам'ятовуванням місця: спершу поточний запис історії
 * отримує `financeReturn` (адреса та сама), потім — сам перехід. «‹ Фінанси» в картці веде назад.
 */
export function useOpenObjectFromFinance() {
  const navigate = useNavigate()
  const location = useLocation()
  const here = location.pathname + location.search
  return async (objectId: string, ret: FinanceReturn) => {
    const prev = (location.state as Record<string, unknown> | null) ?? {}
    await navigate(here, { replace: true, state: { ...prev, financeReturn: ret } })
    await navigate(`/objects/${objectId}`, { state: backState('Фінанси', here) })
  }
}

/**
 * Вікно, відкрите після повернення, закрили — прибрати позначку із запису історії, щоб оновлення
 * сторінки не відкрило його знову.
 */
export function useForgetFinanceReturn() {
  const navigate = useNavigate()
  const location = useLocation()
  return () => {
    const state = location.state as Record<string, unknown> | null
    if (!state || !('financeReturn' in state)) return
    const { financeReturn: _drop, ...rest } = state
    void navigate(location.pathname + location.search, { replace: true, state: rest })
  }
}

/** Після повернення — прокрутити до рядка, на якому натиснули (`data-focus`). */
export function scrollToFocus(focus: string) {
  window.setTimeout(() => {
    // focus — id запису («kind:uuid» або uuid): у лапках селектора безпечний
    const el = document.querySelector(`[data-focus="${focus}"]`)
    el?.scrollIntoView?.({ block: 'center' })
  }, 80)
}
