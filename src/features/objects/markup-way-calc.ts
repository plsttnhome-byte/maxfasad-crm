import { formatPercent } from '@/lib/calc/layers'
import {
  type MarkupRecord,
  markupAmount,
  parsePercent,
  percentToInput,
  qtyTimesPrice,
  shownPercent,
} from '@/lib/calc/markup'
import { formatMoneyExact, formatQty, parseMoney } from '@/lib/format'
import { kopecksToInput, toKopecks } from '@/lib/money'

/**
 * Два способи задати ціну матеріалу для клієнта (міграція 20261215090000):
 *  - «Відсоток» — націнка на собівартість;
 *  - «Ціна для клієнта» — за одиницю (мішок, метр, упаковку); CRM показує суму націнки й відсоток.
 */
export type MarkupWay = 'percent' | 'price'
export type MarkupWayValue = { way: MarkupWay; text: string }

/** Сума до копійки зі справжнім мінусом («−104 грн»), як скрізь у CRM. */
export function exactSigned(k: number): string {
  return k < 0 ? `−${formatMoneyExact(-k)}` : formatMoneyExact(k)
}

/** Розібране значення: відсоток або ціна за одиницю (копійки); `null` — поле порожнє чи неправильне. */
export type ParsedWay = { percent: number; unitPrice: null } | { percent: null; unitPrice: number }

export function parseWay(v: MarkupWayValue): ParsedWay | null {
  if (v.way === 'percent') {
    const p = parsePercent(v.text)
    return p === null ? null : { percent: p, unitPrice: null }
  }
  const k = v.text.trim() === '' ? null : parseMoney(v.text)
  return k === null ? null : { percent: null, unitPrice: k }
}

/** Значення поля з запису: ціна за одиницю → «Ціна», інакше відсоток. */
export function wayOfRecord(r: {
  markup_percent: number | null
  client_unit_price: number | null
}): MarkupWayValue {
  if (r.client_unit_price !== null && r.client_unit_price !== undefined)
    return { way: 'price', text: kopecksToInput(toKopecks(r.client_unit_price)) }
  return { way: 'percent', text: percentToInput(r.markup_percent) }
}

/** Для запиту до бази: { percent } або { price } (гривні числом). */
export function wayToRpc(p: ParsedWay): { percent: number } | { price: number } {
  return p.unitPrice !== null ? { price: p.unitPrice / 100 } : { percent: p.percent }
}

/**
 * Рядок розрахунку одного запису — однаковий у формі, «Огляді» й вікні завершення:
 *  «Відсоток»: «676 грн + 15 % (101,40 грн) = 777,40 грн»;
 *  «Ціна»:     «400 грн × 2 мішок = 800 грн · націнка 124 грн (≈ 18,3 %)».
 * Суми — до копійки (рядок розрахунку має сходитися).
 */
export function markupLine(r: MarkupRecord, unit: string): string {
  if (r.unitPrice !== null && r.unitPrice !== undefined) {
    const client = qtyTimesPrice(r.qty ?? 0, r.unitPrice)
    const markup = client - r.cost
    const pct = shownPercent(markup, r.cost)
    return (
      `${formatMoneyExact(r.unitPrice)} × ${formatQty(r.qty ?? 0)} ${unit}`.trim() +
      ` = ${formatMoneyExact(client)} · націнка ${exactSigned(markup)}` +
      (pct === null ? '' : ` (≈ ${formatPercent(pct)})`)
    )
  }
  if (r.percent !== null && r.percent !== undefined) {
    const markup = markupAmount(r.cost, r.percent)
    return `${formatMoneyExact(r.cost)} + ${percentToInput(r.percent)} % (${formatMoneyExact(markup)}) = ${formatMoneyExact(r.cost + markup)}`
  }
  return formatMoneyExact(r.cost)
}

/** Розклад «для клієнта» з активних записів матеріалів (незавершений об'єкт). */
export function rowsFromUsages(
  usages: readonly {
    id: string
    qty: number
    total_cost: number | null
    markup_percent: number | null
    client_unit_price: number | null
    cancelled_at: string | null
    item: { name: string; unit: { name: string } | null } | null
  }[],
): { id: string; label: string; unit: string; record: MarkupRecord }[] {
  return usages
    .filter((u) => !u.cancelled_at)
    .map((u) => ({
      id: u.id,
      label: u.item?.name ?? 'Матеріал',
      unit: u.item?.unit?.name ?? '',
      record: {
        cost: toKopecks(u.total_cost),
        qty: Number(u.qty),
        percent: u.markup_percent,
        unitPrice: u.client_unit_price === null ? null : toKopecks(u.client_unit_price),
      },
    }))
}

/**
 * Розклад завершеного об'єкта — зі знімка `objects.final_materials` (суми на момент завершення),
 * назви — із записів. Немає знімка (завершено до 20261215090000) — порожньо.
 */
export function rowsFromSnapshot(
  snapshot: unknown,
  names: ReadonlyMap<string, { label: string; unit: string }>,
): { id: string; label: string; unit: string; record: MarkupRecord }[] {
  if (!Array.isArray(snapshot)) return []
  return snapshot.map((x: Record<string, unknown>) => {
    const id = String(x.usage_id ?? '')
    const n = names.get(id)
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
    const unitPrice = num(x.unit_price)
    return {
      id,
      label: n?.label ?? 'Матеріал',
      unit: n?.unit ?? '',
      record: {
        cost: toKopecks(num(x.cost) ?? 0),
        qty: num(x.qty) ?? 0,
        percent: num(x.percent),
        unitPrice: unitPrice === null ? null : toKopecks(unitPrice),
      },
    }
  })
}
