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
