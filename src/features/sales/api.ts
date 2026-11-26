import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { toKopecks } from '@/lib/money'
import { db } from '@/lib/supabase'

export type SaleLine = Tables<'sale_items'> & {
  item: { name: string; unit: { name: string } | null } | null
}
export type Sale = Tables<'sales'> & {
  client: { name: string } | null
  lines: SaleLine[]
}
export type HistoryRow = Tables<'operation_history'>

/** Рядок форми: товар, кількість і ціна — рядками для бази («12.5»). */
export type SaleLineRequest = { item_id: string; qty: string; list_price: string }
export type SaleRequest = {
  /** id продажу створюється у формі заздалегідь — повторне збереження не створить дубль. */
  id: string
  isNew: boolean
  date: string
  client_id: string | null
  buyer_name: string
  amount_received: string
  comment: string
  lines: SaleLineRequest[]
}

const SALE_SELECT =
  '*, client:clients(name), lines:sale_items(*, item:items(name, unit:units(name)))' as const

export const saleKeys = {
  all: ['sales'] as const,
  list: ['sales', 'list'] as const,
  one: (id: string) => ['sales', 'one', id] as const,
  byClient: (clientId: string) => ['sales', 'client', clientId] as const,
  history: (id: string) => ['sales', 'history', id] as const,
  lastPrices: ['sales', 'last-prices'] as const,
}

/** Рядки продажу в порядку запису (`seq`) — так само, як у розподілі в базі. */
function sortLines(sale: Sale): Sale {
  return { ...sale, lines: [...sale.lines].sort((a, b) => a.seq - b.seq) }
}

/** Усі продажі (скасовані теж), новіші першими. */
export function useSales() {
  return useQuery({
    queryKey: saleKeys.list,
    queryFn: async (): Promise<Sale[]> => {
      const { data, error } = await db()
        .from('sales')
        .select(SALE_SELECT)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data as unknown as Sale[]).map(sortLines)
    },
  })
}

export function useSale(id: string | null | undefined) {
  return useQuery({
    queryKey: saleKeys.one(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<Sale | null> => {
      const { data, error } = await db()
        .from('sales')
        .select(SALE_SELECT)
        .eq('id', id ?? '')
        .maybeSingle()
      if (error) throw error
      return data ? sortLines(data as unknown as Sale) : null
    },
  })
}

export function useClientSales(clientId: string | undefined) {
  return useQuery({
    queryKey: saleKeys.byClient(clientId ?? ''),
    enabled: Boolean(clientId),
    queryFn: async (): Promise<Sale[]> => {
      const { data, error } = await db()
        .from('sales')
        .select(SALE_SELECT)
        .eq('client_id', clientId ?? '')
        .order('date', { ascending: false })
      if (error) throw error
      return (data as unknown as Sale[]).map(sortLines)
    },
  })
}

/** Історія змін продажу: заголовок і всі його рядки (зокрема прибрані). */
export function useSaleHistory(sale: Sale | null | undefined) {
  const ids = sale ? [sale.id, ...sale.lines.map((l) => l.id)] : []
  return useQuery({
    queryKey: [...saleKeys.history(sale?.id ?? ''), ids.length],
    enabled: Boolean(sale),
    queryFn: async (): Promise<HistoryRow[]> => {
      const { data, error } = await db()
        .from('operation_history')
        .select('*')
        .in('table_name', ['sales', 'sale_items'])
        .in('record_id', ids)
        .order('changed_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

/** Ціна з останнього продажу кожного товару (для товарів без ціни в картці). */
export function useLastSalePrices() {
  return useQuery({
    queryKey: saleKeys.lastPrices,
    queryFn: async (): Promise<Map<string, number>> => {
      const { data, error } = await db()
        .from('sale_items')
        .select('item_id, list_price, seq')
        .is('cancelled_at', null)
        .order('seq', { ascending: false })
        .limit(1000)
      if (error) throw error
      const prices = new Map<string, number>()
      for (const r of data) if (!prices.has(r.item_id)) prices.set(r.item_id, r.list_price)
      return prices
    },
  })
}

function useInvalidateSales() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: saleKeys.all }),
      qc.invalidateQueries({ queryKey: ['stock'] }),
    ])
}

/** Створити або змінити продаж разом з рядками (база рахує розподіл і собівартість). */
export function useSaveSale() {
  const invalidate = useInvalidateSales()
  return useMutation({
    mutationFn: async (r: SaleRequest) => {
      const { error } = await db().rpc('save_sale', {
        p_id: r.id,
        p_is_new: r.isNew,
        p_date: r.date,
        p_client_id: r.client_id as unknown as string,
        p_buyer_name: r.buyer_name,
        p_amount_received: r.amount_received as unknown as number,
        p_comment: r.comment,
        p_lines: r.lines,
      })
      if (error) throw error
      return r.id
    },
    onSettled: invalidate,
  })
}

export function useCancelSale() {
  const invalidate = useInvalidateSales()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await db().rpc('cancel_sale', { p_id: id, p_reason: reason.trim() })
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Активні рядки продажу (прибрані — лише в історії). */
export const activeLines = (sale: Sale) => sale.lines.filter((l) => !l.cancelled_at)

/** Підсумки продажу в копійках: отримано, собівартість, прибуток. */
export function saleTotals(sale: Sale) {
  const lines = activeLines(sale)
  const received = toKopecks(sale.amount_received)
  const cost = lines.reduce((s, l) => s + toKopecks(l.cost), 0)
  return { received, list: toKopecks(sale.list_total), cost, profit: received - cost }
}

/** Хто купив: клієнт, ім'я текстом або «Роздріб». */
export function saleBuyer(sale: Pick<Sale, 'client' | 'buyer_name'>): string {
  return sale.client?.name ?? (sale.buyer_name || 'Роздріб')
}

/** Короткий перелік товарів: «Клей × 5, Сітка × 1». */
export function saleItemsSummary(sale: Sale, formatQty: (v: number) => string): string {
  return activeLines(sale)
    .map((l) => `${l.item?.name ?? 'Товар'} × ${formatQty(l.qty)}`)
    .join(', ')
}
