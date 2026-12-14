import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { type Op, toOp } from '@/lib/calc/finance'
import { toKopecks } from '@/lib/money'
import { fetchAllPages } from '@/lib/paging'
import { db } from '@/lib/supabase'
import type { Expense } from '../expenses/api'
import type { Payment } from '../payments/api'
import type { StockRow } from '../stock/api'
import { useItems } from '../stock/api'

/**
 * Усі ключі фінансів починаються з 'finance': після будь-якої зміни даних їх перечитує
 * MutationCache (src/app/providers.tsx).
 */
export const financeKeys = {
  ops: (from: string, to: string) => ['finance', 'ops', from, to] as const,
  record: (kind: string, id: string) => ['finance', 'record', kind, id] as const,
  completed: (ids: readonly string[]) => ['finance', 'completed', ...ids] as const,
}

/** Ключ рядка v_operations: id унікальний у межах типу. */
export const operationKey = (r: { kind: string | null; id: string | null }) => `${r.kind}:${r.id}`

/**
 * Рядки v_operations з діловою датою в межах [from, to] (скасовані теж) — УСІ, посторінково:
 * база віддає не більше 1 000 рядків за раз. Порядок — за унікальним ключем
 * (дата, момент запису, тип, id), щоб сторінки не перекривались.
 */
export function useOperations(from: string, to: string) {
  return useQuery({
    queryKey: financeKeys.ops(from, to),
    queryFn: async (): Promise<Op[]> => {
      const rows = await fetchAllPages(
        (a, b) =>
          db()
            .from('v_operations')
            .select('*', { count: 'exact' })
            .gte('date', from)
            .lte('date', to)
            .order('date', { ascending: false })
            .order('happened_at', { ascending: false })
            .order('kind', { ascending: true })
            .order('id', { ascending: true })
            .range(a, b),
        operationKey,
      )
      return rows.map(toOp)
    },
  })
}

/** Поточна вартість складу (Σ items.stock_value) — для складу на початок / кінець періоду. */
export function useStockNow(): { value: number; isPending: boolean } {
  const items = useItems()
  const value = useMemo(
    () => (items.data ?? []).reduce((s, i) => s + toKopecks(i.stock_value), 0),
    [items.data],
  )
  return { value, isPending: items.isPending }
}

/** id товару → назва його одиниці (кг, м², шт…) з наявного списку товарів. */
export function useUnitLookup(): ReadonlyMap<string, string> {
  const items = useItems()
  return useMemo(
    () => new Map((items.data ?? []).flatMap((i) => (i.unit?.name ? [[i.id, i.unit.name]] : []))),
    [items.data],
  )
}

export type OperationRecord =
  | { kind: 'payment'; payment: Payment }
  | { kind: 'expense'; expense: Expense }
  | { kind: 'stock'; row: StockRow }
  | { kind: 'sale'; saleId: string }

/** Запис для наявної картки операції («Змінити», «Скасувати», історія). */
export function useOperationRecord(op: Op | null) {
  return useQuery({
    queryKey: financeKeys.record(op?.kind ?? '', op?.id ?? ''),
    enabled: Boolean(op) && op?.kind !== 'completion' && op?.kind !== 'correction',
    queryFn: async (): Promise<OperationRecord | null> => {
      if (!op) return null
      if (op.kind === 'sale') return { kind: 'sale', saleId: op.id }
      if (op.kind === 'payment') {
        const { data, error } = await db()
          .from('client_payments')
          .select('*')
          .eq('id', op.id)
          .single()
        if (error) throw error
        return { kind: 'payment', payment: data }
      }
      if (op.kind === 'expense') {
        const { data, error } = await db().from('expenses').select('*').eq('id', op.id).single()
        if (error) throw error
        return { kind: 'expense', expense: data }
      }
      const { data, error } = await db()
        .from('v_stock_history')
        .select('*')
        .eq('id', op.id)
        .eq('kind', op.kind)
        .single()
      if (error) throw error
      return { kind: 'stock', row: data }
    },
  })
}

/**
 * Зафіксовані підсумки завершеного об'єкта (копійки) — для деталізації «Роботи на об'єктах».
 * `markup` — заробіток на матеріалах, який уже входить у прибуток (лише для показу; 0 — без нього).
 */
export type CompletedCosts = {
  price: number
  materials: number
  expenses: number
  profit: number
  markup: number
}

/**
 * Підсумки `final_*` завершених об'єктів (лише читання): ціна → матеріали → витрати → прибуток.
 * Ті самі значення, що й у картці об'єкта після завершення.
 */
export function useCompletedCosts(ids: readonly string[], enabled: boolean) {
  return useQuery({
    queryKey: financeKeys.completed(ids),
    enabled: enabled && ids.length > 0,
    queryFn: async (): Promise<Map<string, CompletedCosts>> => {
      const { data, error } = await db()
        .from('objects')
        .select(
          'id, final_price, final_materials_cost, final_expenses_cost, final_profit, final_markup_amount',
        )
        .in('id', [...ids])
      if (error) throw error
      return new Map(
        (data ?? []).map((o) => [
          o.id,
          {
            price: toKopecks(o.final_price),
            materials: toKopecks(o.final_materials_cost),
            expenses: toKopecks(o.final_expenses_cost),
            profit: toKopecks(o.final_profit),
            markup: toKopecks(o.final_markup_amount),
          },
        ]),
      )
    },
  })
}
