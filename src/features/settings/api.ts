import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { db } from '@/lib/supabase'
import type { Tables } from '@/lib/database.types'
import { sortByOrder } from './order'

export type DictTable = 'units' | 'object_statuses' | 'expense_categories'

/** Спільні поля довідників + специфічні (необов'язкові для інших таблиць). */
export type DictRow = {
  id: string
  name: string
  sort: number
  is_hidden: boolean
  is_completed?: boolean
  requires_title?: boolean
}

export type DictPatch = Partial<Pick<DictRow, 'name' | 'sort' | 'is_hidden' | 'requires_title'>>

export const dictKey = (table: DictTable) => ['dict', table] as const

export function useDictionary(table: DictTable) {
  return useQuery({
    queryKey: dictKey(table),
    queryFn: async (): Promise<DictRow[]> => {
      const { data, error } = await db().from(table).select('*')
      if (error) throw error
      return sortByOrder(data as DictRow[])
    },
  })
}

export function useDictionaryMutations(table: DictTable) {
  const queryClient = useQueryClient()
  const invalidate = () => queryClient.invalidateQueries({ queryKey: dictKey(table) })

  const create = useMutation({
    mutationFn: async (values: { name: string; sort: number; requires_title?: boolean }) => {
      const { error } = await db()
        .from(table)
        .insert(values as never)
      if (error) throw error
    },
    onSettled: invalidate,
  })

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: DictPatch }) => {
      const { error } = await db()
        .from(table)
        .update(patch as never)
        .eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })

  /** Кілька змін порядку одним кроком (переміщення вгору/вниз). */
  const reorder = useMutation({
    mutationFn: async (changes: { id: string; sort: number }[]) => {
      for (const { id, sort } of changes) {
        const { error } = await db()
          .from(table)
          .update({ sort } as never)
          .eq('id', id)
        if (error) throw error
      }
    },
    onSettled: invalidate,
  })

  return { create, update, reorder }
}

/**
 * Де використовується категорія витрат: витрати (зокрема скасовані — вони в історії) і рядки
 * кошторисів. Лише лічильники (head-запити), без завантаження самих записів.
 */
export function useCategoryUsage(categoryId: string | null) {
  return useQuery({
    queryKey: ['dict', 'category-usage', categoryId ?? ''],
    enabled: Boolean(categoryId),
    staleTime: 0,
    queryFn: async (): Promise<{ expenses: number; estimateLines: number }> => {
      const [e, l] = await Promise.all([
        db()
          .from('expenses')
          .select('id', { count: 'exact', head: true })
          .eq('category_id', categoryId ?? ''),
        db()
          .from('estimate_lines')
          .select('id', { count: 'exact', head: true })
          .eq('category_id', categoryId ?? ''),
      ])
      if (e.error) throw e.error
      if (l.error) throw l.error
      return { expenses: e.count ?? 0, estimateLines: l.count ?? 0 }
    },
  })
}

/**
 * Видалити невикористану категорію витрат. Чи вона використовується, перевіряє база
 * (витрати, кошториси, історія змін) — для використаної поверне помилку «лише сховати».
 */
export function useDeleteCategory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db().from('expense_categories').delete().eq('id', id)
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: dictKey('expense_categories') }),
  })
}

export type CompanySettings = Pick<Tables<'app_settings'>, 'company_name' | 'phone' | 'logo_path'>

const companyKey = ['app-settings'] as const

export function useCompanySettings() {
  return useQuery({
    queryKey: companyKey,
    queryFn: async (): Promise<CompanySettings> => {
      const { data, error } = await db()
        .from('app_settings')
        .select('company_name, phone, logo_path')
        .single()
      if (error) throw error
      return data
    },
  })
}

export function useSaveCompanySettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (values: { company_name: string; phone: string }) => {
      const { data: auth } = await db().auth.getUser()
      const userId = auth.user?.id
      if (!userId) throw new Error('Потрібно увійти')
      const { error } = await db().from('app_settings').update(values).eq('owner_id', userId)
      if (error) throw error
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: companyKey }),
  })
}

const markupKey = ['app-settings', 'markup'] as const

/** Типова націнка на матеріали — для кожного нового запису матеріалу. */
export function useDefaultMarkup() {
  return useQuery({
    queryKey: markupKey,
    // `null` — значення немає (тоді поле в новому об'єкті порожнє); ніколи не NaN
    queryFn: async (): Promise<number | null> => {
      const { data, error } = await db()
        .from('app_settings')
        .select('default_markup_percent')
        .single()
      if (error) throw error
      const value = Number(data.default_markup_percent ?? Number.NaN)
      return Number.isFinite(value) ? value : null
    },
  })
}

export function useSaveDefaultMarkup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (percent: number) => {
      const { data: auth } = await db().auth.getUser()
      const userId = auth.user?.id
      if (!userId) throw new Error('Потрібно увійти')
      const { error } = await db()
        .from('app_settings')
        .update({ default_markup_percent: percent })
        .eq('owner_id', userId)
      if (error) throw error
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: markupKey }),
  })
}
