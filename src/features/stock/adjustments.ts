import type { CalcLine } from './adjustment-calc'
import { toKopecks } from '@/lib/money'
/** Дія коригування залишку (як у базі): лише «Списати зі складу». */
export type AdjustReason = 'writeoff'

/** Пояснення дії «Списати зі складу» у формі. */
export const WRITE_OFF_HINT =
  'Коли матеріал загубили, зіпсували, пошкодили або він більше непридатний. Залишок зменшиться, вартість списаного зменшить прибуток місяця. Гроші не рухаються.'

/**
 * Назва коригування в історії: «Списання зі складу» (старі записи «пошкоджено» / «втрачено» — з
 * уточненням). «Перерахунок» прибрано з CRM: старі перерахунки лишились лише як скасовані записи.
 */
export function adjustReasonLabel(reason: string | null | undefined): string {
  if (reason === 'count') return 'Перерахунок (прибрано з CRM)'
  if (reason === 'damaged') return 'Списання зі складу (пошкоджено)'
  if (reason === 'lost') return 'Списання зі складу (втрачено)'
  if (reason === 'writeoff') return 'Списання зі складу'
  return 'Списання зі складу'
}

/**
 * Автоматична ціна одиниці списання для історії змін — з того самого збереженого стану запису
 * («було» або «стало»): сума / кількість. Лише для автоматичної ціни (`unit_cost` = null) і лише з
 * остаточного стану; немає стану, суми чи кількості — null (число не вигадується).
 */
export function autoUnitPrice(state: Record<string, unknown> | null): number | null {
  if (!state || state.unit_cost !== null) return null
  const { total_cost: total, qty } = state
  if (total === null || total === undefined || qty === null || qty === undefined) return null
  const q = Math.abs(Number(qty))
  const t = Number(total)
  if (!Number.isFinite(q) || !Number.isFinite(t) || q === 0) return null
  return t / q
}

/** Партії запису (вартість у гривнях) → рядки розрахунку (копійки) для показу джерел FIFO. */
export function toCalcLines(
  lines: readonly { qty: number; value: number; layer: CalcLine['layer'] }[],
): CalcLine[] {
  return lines.map((l) => ({ qty: Number(l.qty), kopecks: toKopecks(l.value), layer: l.layer }))
}
