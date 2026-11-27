/**
 * Кошторис і план / факт — чисті функції. Суми — копійки.
 * Порівняння рахує база (`v_object_plan_vs_fact`); тут — підсумки, відхилення й підготовка копії.
 */
import { lineTotalKopecks } from './stock'

/** Сума рядка «кількість × ціна» з округленням до копійки — як у базі. */
export function estimateLineKopecks(qty: string | null, price: string | null): number {
  if (!qty || !price) return 0
  return lineTotalKopecks(qty, price)
}

/**
 * Ключ разової категорії — такий самий, як у `v_object_plan_vs_fact`:
 * без пробілів по краях, кілька пробілів — один, малі літери.
 */
export function oneTimeKey(name: string): string {
  return `once:${name.trim().replace(/\s+/g, ' ').toLowerCase()}`
}

export type PlanFactRowLike = {
  kind: string | null
  key: string | null
  plan_amount: number | null
  fact_amount: number | null
}

export type Deviation =
  | { state: 'over'; amount: number } // факт більший за план — перевитрата
  | { state: 'saving'; amount: number } // факт менший за план — економія
  | { state: 'equal'; amount: 0 }
  | { state: 'unplanned'; amount: number } // не було в плані
  | { state: 'no-fact'; amount: number } // у плані, факту ще немає

/** Відхилення одного рядка: факт − план. */
export function deviationOf(
  planK: number | null,
  factK: number | null,
  completed: boolean,
): Deviation {
  if (planK === null) return { state: 'unplanned', amount: factK ?? 0 }
  if (factK === null) {
    return completed ? { state: 'saving', amount: planK } : { state: 'no-fact', amount: planK }
  }
  if (factK > planK) return { state: 'over', amount: factK - planK }
  if (factK < planK) return { state: 'saving', amount: planK - factK }
  return { state: 'equal', amount: 0 }
}

export type PlanFactTotals = {
  planCost: number
  factCost: number
  /** null без вартості робіт. */
  planProfit: number | null
  factProfit: number | null
}

/** Разом: собівартість за планом і фактом, прибуток від вартості робіт. */
export function planFactTotals(
  rows: readonly { planK: number | null; factK: number | null }[],
  priceK: number | null,
): PlanFactTotals {
  const planCost = rows.reduce((s, r) => s + (r.planK ?? 0), 0)
  const factCost = rows.reduce((s, r) => s + (r.factK ?? 0), 0)
  return {
    planCost,
    factCost,
    planProfit: priceK === null ? null : priceK - planCost,
    factProfit: priceK === null ? null : priceK - factCost,
  }
}

export type EstimateSection = 'client' | 'material' | 'expense'

export type SourceLine = {
  section: string
  sort: number
  name: string
  unit: string
  qty: number | null
  price: number | null
  item_id: string | null
  category_id: string | null
  amount: number
}

export type CopyItem = {
  id: string
  name: string
  archived_at: string | null
  avg_cost: number | null
}
export type CopyCategory = { id: string; name: string; is_hidden: boolean }

export type CopyLine = {
  section: EstimateSection
  sort: number
  name: string
  unit: string
  qty: number | null
  price: number | null
  item_id: string | null
  category_id: string | null
  amount: number
}

/**
 * Копія кошторису з іншого об'єкта (усі частини, лише в порожній кошторис):
 * ціни матеріалів — поточна собівартість складу (без закупівель — ціна з копійованого рядка);
 * архівні товари й приховані категорії пропускаються й повертаються в `skipped`.
 */
export function prepareCopy(
  lines: readonly SourceLine[],
  items: readonly CopyItem[],
  categories: readonly CopyCategory[],
): { rows: CopyLine[]; skipped: string[] } {
  const itemById = new Map(items.map((i) => [i.id, i]))
  const catById = new Map(categories.map((c) => [c.id, c]))
  const rows: CopyLine[] = []
  const skipped: string[] = []
  for (const l of lines) {
    const base = {
      sort: l.sort,
      name: l.name,
      unit: l.unit,
      qty: l.qty,
      price: l.price,
      item_id: l.item_id,
      category_id: l.category_id,
      amount: l.amount,
    }
    if (l.section === 'material') {
      const item = l.item_id ? itemById.get(l.item_id) : undefined
      if (!item || item.archived_at) {
        skipped.push(`товар «${item?.name ?? 'невідомий'}» (в архіві)`)
        continue
      }
      rows.push({ ...base, section: 'material', price: item.avg_cost ?? l.price })
    } else if (l.section === 'expense') {
      if (l.category_id) {
        const cat = catById.get(l.category_id)
        if (!cat || cat.is_hidden) {
          skipped.push(`категорія «${cat?.name ?? 'невідома'}» (схована)`)
          continue
        }
      }
      rows.push({ ...base, section: 'expense' })
    } else {
      rows.push({ ...base, section: 'client' })
    }
  }
  return { rows, skipped }
}
