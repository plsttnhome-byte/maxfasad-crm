import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { type CopyLine, type EstimateSection, prepareCopy } from '@/lib/calc/estimate'
import { db } from '@/lib/supabase'
import { toHryvnias } from '@/lib/money'

export type EstimateLine = Tables<'estimate_lines'>
export type PlanFactRow = Tables<'v_object_plan_vs_fact'>

/** Рядок для збереження. Ціни й кількості — рядки «12.5», щоб не губити знаки. */
export type EstimateLineInput = {
  section: EstimateSection
  name: string
  unit: string
  qty: string | null
  price: string | null
  item_id: string | null
  category_id: string | null
  /** Лише для витрат; у рядках для клієнта й матеріалах суму рахує база. */
  amount: string | null
}

export const estimateKeys = {
  lines: (objectId: string) => ['objects', objectId, 'estimate'] as const,
  planFact: (objectId: string) => ['objects', objectId, 'plan-fact'] as const,
}

/** Рядки кошторису об'єкта в порядку: частина → sort → створення. */
export function useEstimateLines(objectId: string | undefined) {
  return useQuery({
    queryKey: estimateKeys.lines(objectId ?? ''),
    enabled: Boolean(objectId),
    queryFn: async (): Promise<EstimateLine[]> => {
      const { data, error } = await db()
        .from('estimate_lines')
        .select('*')
        .eq('object_id', objectId ?? '')
        .order('sort', { ascending: true })
        .order('created_at', { ascending: true })
      if (error) throw error
      return data
    },
  })
}

/** План / факт об'єкта (перегляд бази; факт — нескасовані використання й витрати). */
export function usePlanVsFact(objectId: string | undefined) {
  return useQuery({
    queryKey: estimateKeys.planFact(objectId ?? ''),
    enabled: Boolean(objectId),
    queryFn: async (): Promise<PlanFactRow[]> => {
      const { data, error } = await db()
        .from('v_object_plan_vs_fact')
        .select('*')
        .eq('object_id', objectId ?? '')
      if (error) throw error
      return data
    },
  })
}

/** Після будь-якої зміни кошторису: рядки, план / факт, сам об'єкт (дата зміни). */
function useInvalidateEstimate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['objects'] })
}

/** Нове місце в кінці частини. */
export function nextSort(lines: readonly EstimateLine[], section: EstimateSection): number {
  const inSection = lines.filter((l) => l.section === section)
  return inSection.length === 0 ? 0 : Math.max(...inSection.map((l) => l.sort)) + 1
}

export function useSaveEstimateLine() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async ({
      id,
      objectId,
      sort,
      values,
    }: {
      id?: string
      objectId: string
      sort: number
      values: EstimateLineInput
    }) => {
      const fields = {
        name: values.name,
        unit: values.unit,
        qty: values.qty as unknown as number | null,
        price: values.price as unknown as number | null,
        item_id: values.item_id,
        category_id: values.category_id,
        ...(values.amount !== null ? { amount: values.amount as unknown as number } : {}),
      }
      const { error } = id
        ? await db().from('estimate_lines').update(fields).eq('id', id)
        : await db()
            .from('estimate_lines')
            .insert({ ...fields, object_id: objectId, section: values.section, sort })
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

export function useDeleteEstimateLine() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db().from('estimate_lines').delete().eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/**
 * Вище / нижче: новий порядок частини → `sort` = 0, 1, 2…; пишуться лише змінені рядки.
 * `ordered` — рядки частини в поточному порядку.
 */
export function useMoveEstimateLine() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async ({
      ordered,
      id,
      step,
    }: {
      ordered: readonly EstimateLine[]
      id: string
      step: -1 | 1
    }) => {
      const list = [...ordered]
      const from = list.findIndex((l) => l.id === id)
      const to = from + step
      if (from < 0 || to < 0 || to >= list.length) return
      const [moved] = list.splice(from, 1)
      if (moved) list.splice(to, 0, moved)
      for (const [index, line] of list.entries()) {
        if (line.sort === index) continue
        const { error } = await db()
          .from('estimate_lines')
          .update({ sort: index })
          .eq('id', line.id)
        if (error) throw error
      }
    },
    onSettled: invalidate,
  })
}

/** «Погоджено з клієнтом»: час ставить сервер (повторне погодження оновлює дату). */
export function useApproveEstimate() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async (objectId: string) => {
      const { error } = await db()
        .from('objects')
        .update({ estimate_approved_at: new Date().toISOString() })
        .eq('id', objectId)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** «Взяти як вартість робіт»: сума кошторису для клієнта → вартість робіт об'єкта. */
export function useTakeEstimateAsPrice() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async ({ objectId, totalK }: { objectId: string; totalK: number }) => {
      const { error } = await db()
        .from('objects')
        .update({ price: toHryvnias(totalK) as unknown as number })
        .eq('id', objectId)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** «Оновити ціни зі складу»: лише за явною дією; повертає кількість змінених рядків. */
export function useRefreshMaterialPrices() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async (changes: { id: string; price: number }[]): Promise<number> => {
      for (const c of changes) {
        const { error } = await db()
          .from('estimate_lines')
          .update({ price: c.price })
          .eq('id', c.id)
        if (error) throw error
      }
      return changes.length
    },
    onSettled: invalidate,
  })
}

/** Копіювати кошторис з іншого об'єкта — лише в порожній; одна вставка (усе або нічого). */
export function useCopyEstimate() {
  const invalidate = useInvalidateEstimate()
  return useMutation({
    mutationFn: async ({
      fromObjectId,
      toObjectId,
    }: {
      fromObjectId: string
      toObjectId: string
    }): Promise<{ copied: number; skipped: string[] }> => {
      const target = await db()
        .from('estimate_lines')
        .select('id', { count: 'exact', head: true })
        .eq('object_id', toObjectId)
      if (target.error) throw target.error
      if ((target.count ?? 0) > 0)
        throw new Error('Кошторис уже не порожній — копіювати можна лише в порожній')

      const [source, items, categories] = await Promise.all([
        db().from('estimate_lines').select('*').eq('object_id', fromObjectId).order('sort'),
        db().from('items').select('id, name, archived_at, avg_cost'),
        db().from('expense_categories').select('id, name, is_hidden'),
      ])
      if (source.error) throw source.error
      if (items.error) throw items.error
      if (categories.error) throw categories.error
      if (source.data.length === 0)
        throw new Error("В об'єкта, з якого копіюємо, кошторис порожній")

      const { rows, skipped } = prepareCopy(source.data, items.data, categories.data)
      if (rows.length > 0) {
        const { error } = await db()
          .from('estimate_lines')
          .insert(rows.map((r: CopyLine) => ({ ...r, object_id: toObjectId })))
        if (error) throw error
      }
      return { copied: rows.length, skipped }
    },
    onSettled: invalidate,
  })
}
