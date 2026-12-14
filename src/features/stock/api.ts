import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useConfirmStockChange } from '@/components/shared/stock-effects-context'
import type { AdjustReason } from './adjustments'
import type { Json, Tables } from '@/lib/database.types'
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
  /**
   * Націнка цього запису, % (міграція 20261214180000). Не передається — база бере відсоток самого
   * запису, а для нового — типовий з Налаштувань; на об'єкті зі старим розрахунком — не передається.
   */
  markup_percent?: number
  /** Або ціна для клієнта за одиницю, рядком «400.00» (міграція 20261215090000). */
  client_unit_price?: string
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
export function useRecordHistory(
  table: 'purchases' | 'usages' | 'stock_adjustments',
  id: string | undefined,
) {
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
  const confirm = useConfirmStockChange()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: PurchaseInput }) => {
      const args = {
        p_id: (id ?? null) as unknown as string,
        p_date: values.date,
        p_item_id: values.item_id,
        p_qty: values.qty as unknown as number,
        p_unit_cost: values.unit_cost as unknown as number,
        p_comment: values.comment,
      }
      await confirm('save_purchase', args)
      const { data, error } = await db().rpc('save_purchase', args)
      if (error) throw error
      return data
    },
    onSettled: invalidate,
  })
}

export function useCancelPurchase() {
  const invalidate = useInvalidateStock()
  const confirm = useConfirmStockChange()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const args = { p_id: id, p_reason: reason.trim() }
      await confirm('cancel_purchase', args)
      const { error } = await db().rpc('cancel_purchase', args)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Списання зі складу: скільки, ціна (вручну або за найстарішими закупівлями), дата, коментар. */
export type AdjustmentInput = {
  /** Є — зміна наявного коригування (товар, дата й дія не змінюються). */
  id?: string
  item_id: string
  date: string
  reason: AdjustReason
  /** Рядок для бази («12.5»): списати або фактично на складі. */
  qty: string
  /** Ціна одиниці, введена вручну («120.5»); null — автоматично за FIFO (надлишку — обов'язково). */
  unit_cost: string | null
  comment: string
}

export function useSaveAdjustment() {
  const invalidate = useInvalidateStock()
  const qc = useQueryClient()
  const confirm = useConfirmStockChange()
  return useMutation({
    mutationFn: async (v: AdjustmentInput): Promise<string> => {
      const args = {
        p_item_id: v.item_id,
        p_date: v.date,
        p_reason: v.reason,
        p_qty: v.qty as unknown as number,
        p_unit_cost: (v.unit_cost ?? null) as unknown as number,
        p_comment: v.comment,
        p_id: (v.id ?? null) as unknown as string,
      }
      await confirm('save_stock_adjustment', args)
      const { data, error } = await db().rpc('save_stock_adjustment', args)
      if (error) throw error
      return data
    },
    onSettled: () => Promise.all([invalidate(), qc.invalidateQueries({ queryKey: ['finance'] })]),
  })
}

/** Звідки партія: закупівля (дата, кількість, ціна). */
export type LayerSource = {
  purchase: { date: string; qty: number; unit_cost: number } | null
}

/** Партія складу з поточним залишком і джерелом ціни. */
export type StockLayer = LayerSource & {
  id: string
  date: string
  seq: number
  remaining_qty: number
  remaining_value: number
}

const LAYER_SOURCE = 'purchase:purchases!stock_layers_purchase_id_fkey(date, qty, unit_cost)'

/** Партії товару з залишком у порядку FIFO (найстаріша перша) — для ціни списання у формі. */
export function useItemLayers(itemId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['stock', 'layers', itemId ?? ''],
    enabled: Boolean(itemId) && enabled,
    queryFn: async (): Promise<StockLayer[]> => {
      const { data, error } = await db()
        .from('stock_layers')
        .select(`id, date, seq, remaining_qty, remaining_value, ${LAYER_SOURCE}`)
        .eq('item_id', itemId ?? '')
        .gt('remaining_qty', 0)
        .order('date', { ascending: true })
        .order('seq', { ascending: true })
      if (error) throw error
      return data as unknown as StockLayer[]
    },
  })
}

/** Як розраховано коригування: з яких партій (FIFO) і скільки переоцінено решту залишку. */
export type AdjustmentCalc = {
  lines: {
    qty: number
    value: number
    layer: LayerSource & { id: string; date: string; seq: number }
  }[]
  /** Різниця ручної ціни від FIFO, перенесена на решту партій (+ зменшила залишок). */
  revalued: number
  /** Та сама різниця по партіях: зміна залишкової вартості партії (− зменшила). */
  revaluations: { layer_id: string; amount: number }[]
}

export function useAdjustmentCalc(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['stock', 'adjustment-calc', id ?? ''],
    enabled: Boolean(id) && enabled,
    queryFn: async (): Promise<AdjustmentCalc> => {
      const [alloc, reval] = await Promise.all([
        db()
          .from('stock_allocations')
          .select(
            `qty, value, layer:stock_layers!stock_allocations_layer_id_fkey(id, date, seq, ${LAYER_SOURCE})`,
          )
          .eq('adjustment_id', id ?? ''),
        db()
          .from('stock_revaluations')
          .select('amount, layer_id')
          .eq('adjustment_id', id ?? ''),
      ])
      if (alloc.error) throw alloc.error
      if (reval.error) throw reval.error
      type Line = AdjustmentCalc['lines'][number]
      const lines = ((alloc.data ?? []) as unknown as Line[]).sort(
        (a, b) => a.layer.date.localeCompare(b.layer.date) || a.layer.seq - b.layer.seq,
      )
      // сума змін партій зі знаком «−» = скільки вартості знято з решти залишку
      const revalued = -(reval.data ?? []).reduce((s, r) => s + Number(r.amount), 0)
      const revaluations = (reval.data ?? []).map((r) => ({
        layer_id: r.layer_id,
        amount: Number(r.amount),
      }))
      return { lines, revalued: Math.round(revalued * 100) / 100, revaluations }
    },
  })
}

/** Списання до збереження — так, як його збереже база на ЙОГО дату (FIFO на ту дату). */
export type WriteoffPreview = {
  /** Сума списання (ручна ціна — кількість × ціна). */
  total: number
  /** Скільки дали б найстаріші закупівлі на ту дату (автоматична частина). */
  autoTotal: number
  /** З яких партій і скільки — у порядку FIFO. */
  lines: AdjustmentCalc['lines']
}

/** Параметри списання для точного перегляду; null — рахувати нічого. */
export type WriteoffPreviewArgs = {
  id?: string
  item_id: string
  date: string
  qty: string
  unit_cost: string | null
}

/** Точну суму порахувати не вдалося (а не «товару не вистачає»). */
export const WRITEOFF_PREVIEW_UNAVAILABLE =
  'Не вдалося точно порахувати суму на цю дату. Спробуйте ще раз — без точної суми списання не зберігається.'

/**
 * Точний перегляд списання заднім числом: та сама функція бази, що й під час збереження
 * (`preview_stock_change` → `self`), у транзакції, яку база одразу відкочує, — нічого не зберігається.
 * Помилка бази (напр. «Не вистачає товару…») — повідомленням помилки.
 */
export function useWriteoffPreview(args: WriteoffPreviewArgs | null) {
  return useQuery({
    queryKey: ['stock', 'writeoff-preview', args],
    enabled: Boolean(args),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async (): Promise<WriteoffPreview> => {
      const a = args!
      const { data, error } = await db().rpc('preview_stock_change', {
        p_fn: 'save_stock_adjustment',
        p_args: {
          p_item_id: a.item_id,
          p_date: a.date,
          p_reason: 'writeoff',
          p_qty: a.qty,
          p_unit_cost: a.unit_cost,
          p_comment: '',
          ...(a.id ? { p_id: a.id } : {}),
        },
      })
      if (error) throw new Error(WRITEOFF_PREVIEW_UNAVAILABLE)
      const r = (data ?? {}) as {
        error?: string
        self?: {
          total: number | string
          auto_total: number | string
          lines: AdjustmentCalc['lines']
        } | null
      }
      if (r.error) throw new Error(r.error)
      if (!r.self || r.self.total === null || r.self.total === undefined) {
        throw new Error(WRITEOFF_PREVIEW_UNAVAILABLE)
      }
      return {
        total: Number(r.self.total),
        autoTotal: Number(r.self.auto_total),
        lines: costLines(r.self.lines),
      }
    },
  })
}

/** Партії, з яких запис узяв товар (FIFO): кількість, вартість і закупівля кожної партії. */
export type CostLine = AdjustmentCalc['lines'][number]

const costLines = (lines: CostLine[] | null | undefined): CostLine[] =>
  (lines ?? []).map((l) => ({ qty: Number(l.qty), value: Number(l.value), layer: l.layer }))

/** Точну собівартість порахувати не вдалося (а не «товару не вистачає»). */
export const COST_PREVIEW_UNAVAILABLE =
  'Не вдалося точно порахувати собівартість. Її порахує база під час збереження.'

/**
 * Запис до збереження — так, як його збереже база на ЙОГО дату (FIFO на ту дату): та сама функція
 * бази, що й під час збереження (`preview_stock_change` → `self`), у транзакції, яку база одразу
 * відкочує, — нічого не зберігається. Помилка бази (напр. «Не вистачає товару…») — повідомленням.
 */
async function previewSelf<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc('preview_stock_change', {
    p_fn: fn,
    p_args: args as Json,
  })
  if (error) throw new Error(COST_PREVIEW_UNAVAILABLE)
  const r = (data ?? {}) as { error?: string; self?: T | null }
  if (r.error) throw new Error(r.error)
  if (!r.self) throw new Error(COST_PREVIEW_UNAVAILABLE)
  return r.self
}

/** Використання до збереження: точна собівартість і партії. */
export type UsagePreview = { total: number; lines: CostLine[] }
export type UsagePreviewArgs = {
  id?: string
  object_id: string
  item_id: string
  date: string
  qty: string
  /** Коментар, як під час збереження: у матеріалі завершеного об'єкта його змінювати не можна. */
  comment: string
}

export function useUsagePreview(args: UsagePreviewArgs | null) {
  return useQuery({
    queryKey: ['stock', 'usage-preview', args],
    enabled: Boolean(args),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async (): Promise<UsagePreview> => {
      const a = args!
      const self = await previewSelf<{ total: number | string; lines: CostLine[] }>('save_usage', {
        p_id: a.id ?? null,
        p_date: a.date,
        p_object_id: a.object_id,
        p_item_id: a.item_id,
        p_qty: a.qty,
        p_comment: a.comment,
      })
      return { total: Number(self.total), lines: costLines(self.lines) }
    },
  })
}

/** Продаж до збереження: точна собівартість кожного рядка і партії. */
export type SalePreview = {
  total: number
  items: { item_id: string; cost: number; lines: CostLine[] }[]
}
export type SalePreviewArgs = {
  id: string
  is_new: boolean
  date: string
  lines: { item_id: string; qty: string; list_price: string }[]
}

export function useSalePreview(args: SalePreviewArgs | null) {
  return useQuery({
    queryKey: ['stock', 'sale-preview', args],
    enabled: Boolean(args),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async (): Promise<SalePreview> => {
      const a = args!
      // покупець і отримана сума на собівартість не впливають: не перевіряти їх у перегляді
      const self = await previewSelf<{
        total: number | string
        items: { item_id: string; cost: number | string; lines: CostLine[] }[]
      }>('save_sale', {
        p_id: a.id,
        p_is_new: a.is_new,
        p_date: a.date,
        p_client_id: null,
        p_buyer_name: '',
        p_amount_received: 0,
        p_comment: '',
        p_lines: a.lines,
      })
      return {
        total: Number(self.total),
        items: (self.items ?? []).map((i) => ({
          item_id: i.item_id,
          cost: Number(i.cost),
          lines: costLines(i.lines),
        })),
      }
    },
  })
}

/** Збережений запис: з яких партій (FIFO) взято товар — для картки використання й рядка продажу. */
export function useRecordSources(column: 'usage_id' | 'sale_item_id', id: string | undefined) {
  return useQuery({
    queryKey: ['stock', 'record-sources', column, id ?? ''],
    enabled: Boolean(id),
    queryFn: async (): Promise<CostLine[]> => {
      const { data, error } = await db()
        .from('stock_allocations')
        .select(
          `qty, value, layer:stock_layers!stock_allocations_layer_id_fkey(id, date, seq, ${LAYER_SOURCE})`,
        )
        .eq(column, id ?? '')
      if (error) throw error
      return costLines(data as unknown as CostLine[]).sort(
        (a, b) => a.layer.date.localeCompare(b.layer.date) || a.layer.seq - b.layer.seq,
      )
    },
  })
}

export function useCancelAdjustment() {
  const invalidate = useInvalidateStock()
  const qc = useQueryClient()
  const confirm = useConfirmStockChange()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const args = { p_id: id, p_reason: reason.trim() }
      await confirm('cancel_stock_adjustment', args)
      const { error } = await db().rpc('cancel_stock_adjustment', args)
      if (error) throw error
    },
    onSettled: () => Promise.all([invalidate(), qc.invalidateQueries({ queryKey: ['finance'] })]),
  })
}

/** Повне видалення товару без жодної історії (база перевіряє ще раз). */
export function useDeleteItem() {
  const invalidate = useInvalidateStock()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db().rpc('delete_item', { p_id: id })
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Чи є товар у рядках кошторису (тоді видалити його не можна — лише архів). */
export function useItemInEstimates(itemId: string | undefined) {
  return useQuery({
    queryKey: ['stock', 'in-estimates', itemId ?? ''],
    enabled: Boolean(itemId),
    queryFn: async (): Promise<boolean> => {
      const { count, error } = await db()
        .from('estimate_lines')
        .select('id', { count: 'exact', head: true })
        .eq('item_id', itemId ?? '')
      if (error) throw error
      return (count ?? 0) > 0
    },
  })
}

/** Використання на об'єкті: створити або змінити (база перераховує собівартість). */
export function useSaveUsage() {
  const invalidate = useInvalidateStock()
  const confirm = useConfirmStockChange()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: UsageInput }) => {
      const args = {
        p_id: (id ?? null) as unknown as string,
        p_date: values.date,
        p_object_id: values.object_id,
        p_item_id: values.item_id,
        p_qty: values.qty as unknown as number,
        p_comment: values.comment,
        ...(values.markup_percent === undefined ? {} : { p_markup_percent: values.markup_percent }),
        ...(values.client_unit_price === undefined
          ? {}
          : { p_client_unit_price: values.client_unit_price as unknown as number }),
      }
      await confirm('save_usage', args)
      const { data, error } = await db().rpc('save_usage', args)
      if (error) throw error
      return data
    },
    onSettled: invalidate,
  })
}

export function useCancelUsage() {
  const invalidate = useInvalidateStock()
  const confirm = useConfirmStockChange()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const args = { p_id: id, p_reason: reason.trim() }
      await confirm('cancel_usage', args)
      const { error } = await db().rpc('cancel_usage', args)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Групи товарів для фільтра й підказок: без повторів, за абеткою. */
/** Назва без зайвих пробілів: «  Клеї   фасадні » → «Клеї фасадні». */
export function cleanName(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Однакові назви без огляду на регістр і пробіли (як унікальність одиниць у базі). */
export function sameName(a: string, b: string): boolean {
  return cleanName(a).toLocaleLowerCase('uk') === cleanName(b).toLocaleLowerCase('uk')
}

/**
 * Нова група: якщо така вже є (інший регістр чи пробіли) — береться наявне написання,
 * щоб не з'являлися дублікати.
 */
export function resolveGroupName(input: string, groups: readonly string[]): string {
  const name = cleanName(input)
  return groups.find((g) => sameName(g, name)) ?? name
}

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
    reason: null,
    is_inflow: false,
    price_manual: null,
  }
}
