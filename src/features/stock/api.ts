import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { fetchAllPages } from '@/lib/paging'
import { db } from '@/lib/supabase'
import { dictKey } from '../settings/api'

export type Item = Tables<'items'> & { unit: { name: string } | null }
export type StockRow = Tables<'v_stock_history'>
export type Usage = Tables<'usages'> & {
  item: { name: string; unit: { name: string } | null } | null
}
export type HistoryRow = Tables<'operation_history'>

export type ItemInput = {
  name: string
  unit_id: string
  group_name: string
  min_stock: string | null
  default_sale_price: string | null
  notes: string
}
export type PurchaseInput = {
  date: string
  item_id: string
  qty: string
  unit_cost: string
  comment: string
}
export type UsageInput = {
  date: string
  object_id: string
  item_id: string
  qty: string
  comment: string
}

export const stockKeys = {
  items: ['stock', 'items'] as const,
  history: (itemId?: string) => ['stock', 'history', itemId ?? 'all'] as const,
  objectUsages: (objectId: string) => ['stock', 'usages', objectId] as const,
  recordHistory: (table: string, id: string) => ['stock', 'record-history', table, id] as const,
}

/** Усі товари (активні й архівні) з назвою одиниці. */
export function useItems() {
  return useQuery({
    queryKey: stockKeys.items,
    queryFn: async (): Promise<Item[]> => {
      const { data, error } = await db()
        .from('items')
        .select('*, unit:units(name)')
        .order('name', { ascending: true })
      if (error) throw error
      return data as Item[]
    },
  })
}

/**
 * Рух складу: закупівлі, використання й продажі, скасовані теж; новіші першими.
 * Усі записи — посторінково (база віддає не більше 1 000 рядків за раз).
 */
export function useStockHistory(itemId?: string) {
  return useQuery({
    queryKey: stockKeys.history(itemId),
    queryFn: (): Promise<StockRow[]> =>
      fetchAllPages(
        (a, b) => {
          let q = db().from('v_stock_history').select('*', { count: 'exact' })
          if (itemId) q = q.eq('item_id', itemId)
          return q
            .order('date', { ascending: false })
            .order('seq', { ascending: false })
            .order('kind', { ascending: true })
            .order('id', { ascending: true })
            .range(a, b)
        },
        (r) => `${r.kind}:${r.id}`,
      ),
  })
}

/** Матеріали, використані на об'єкті. */
export function useObjectUsages(objectId: string | undefined) {
  return useQuery({
    queryKey: stockKeys.objectUsages(objectId ?? ''),
    enabled: Boolean(objectId),
    queryFn: async (): Promise<Usage[]> => {
      const { data, error } = await db()
        .from('usages')
        .select('*, item:items(name, unit:units(name))')
        .eq('object_id', objectId ?? '')
        .order('date', { ascending: false })
        .order('seq', { ascending: false })
      if (error) throw error
      return data as Usage[]
    },
  })
}

/** Історія змін одного запису (закупівлі або використання). */
export function useRecordHistory(table: 'purchases' | 'usages', id: string | undefined) {
  return useQuery({
    queryKey: stockKeys.recordHistory(table, id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<HistoryRow[]> => {
      const { data, error } = await db()
        .from('operation_history')
        .select('*')
        .eq('table_name', table)
        .eq('record_id', id ?? '')
        .order('changed_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

/** Після будь-якого руху: склад, підсумки об'єктів, історії. */
function useInvalidateStock() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['stock'] }),
      qc.invalidateQueries({ queryKey: ['objects'] }),
    ])
}

export function useSaveItem() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: ItemInput }): Promise<string> => {
      // числа — рядками «12.5», щоб не втрачати знаки
      const payload = values as unknown as Tables<'items'>
      if (id) {
        const { error } = await db().from('items').update(payload).eq('id', id)
        if (error) throw error
        return id
      }
      const { data, error } = await db().from('items').insert(payload).select('id').single()
      if (error) throw error
      return data.id
    },
    onSettled: invalidate,
  })
}

export function useSetItemArchived() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const { error } = await db()
        .from('items')
        .update({ archived_at: archived ? new Date().toISOString() : null })
        .eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** «+ Нова одиниця» з форми товару: повертає id. */
export function useCreateUnit() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ name, sort }: { name: string; sort: number }): Promise<string> => {
      const { data, error } = await db()
        .from('units')
        .insert({ name: name.trim(), sort })
        .select('id')
        .single()
      if (error) throw error
      return data.id
    },
    onSettled: () => qc.invalidateQueries({ queryKey: dictKey('units') }),
  })
}

/** Закупівля: створити або змінити (база перераховує собівартість товару). */
export function useSavePurchase() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: PurchaseInput }) => {
      const { data, error } = await db().rpc('save_purchase', {
        p_id: (id ?? null) as unknown as string,
        p_date: values.date,
        p_item_id: values.item_id,
        p_qty: values.qty as unknown as number,
        p_unit_cost: values.unit_cost as unknown as number,
        p_comment: values.comment,
      })
      if (error) throw error
      return data
    },
    onSettled: invalidate,
  })
}

export function useCancelPurchase() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await db().rpc('cancel_purchase', { p_id: id, p_reason: reason.trim() })
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Використання на об'єкті: створити або змінити (база перераховує собівартість). */
export function useSaveUsage() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: UsageInput }) => {
      const { data, error } = await db().rpc('save_usage', {
        p_id: (id ?? null) as unknown as string,
        p_date: values.date,
        p_object_id: values.object_id,
        p_item_id: values.item_id,
        p_qty: values.qty as unknown as number,
        p_comment: values.comment,
      })
      if (error) throw error
      return data
    },
    onSettled: invalidate,
  })
}

export function useCancelUsage() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await db().rpc('cancel_usage', { p_id: id, p_reason: reason.trim() })
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Групи товарів для фільтра й підказок: без повторів, за абеткою. */
export function itemGroups(items: readonly Pick<Item, 'group_name'>[]): string[] {
  return [...new Set(items.map((i) => i.group_name.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'uk'),
  )
}

/** Запис використання → рядок історії складу (для спільної картки запису). */
export function usageToRow(u: Usage, objectAddress: string): StockRow {
  const qty = Number(u.qty)
  return {
    id: u.id,
    owner_id: u.owner_id,
    kind: 'usage',
    date: u.date,
    seq: u.seq,
    item_id: u.item_id,
    item_name: u.item?.name ?? '',
    unit_name: u.item?.unit?.name ?? '',
    qty: u.qty,
    unit_cost: u.total_cost === null || qty === 0 ? null : Number(u.total_cost) / qty,
    amount: u.total_cost,
    object_id: u.object_id,
    object_address: objectAddress,
    comment: u.comment,
    cancelled_at: u.cancelled_at,
    cancel_reason: u.cancel_reason,
    created_at: u.created_at,
    used_after: false,
    sale_id: null,
    buyer: null,
  }
}
