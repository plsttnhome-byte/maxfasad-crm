import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { db } from '@/lib/supabase'
import { dictKey } from '../settings/api'

export type Expense = Tables<'expenses'>
export type HistoryRow = Tables<'operation_history'>
export type ExpenseInput = {
  date: string
  amount: string
  category_id: string
  object_id: string | null
  title: string
  comment: string
}

export const expenseKeys = {
  byObject: (objectId: string) => ['expenses', 'object', objectId] as const,
  general: ['expenses', 'general'] as const,
  titles: (categoryId: string) => ['expenses', 'titles', categoryId] as const,
  history: (id: string) => ['expenses', 'history', id] as const,
}

/** Витрати об'єкта, разом зі скасованими (у списку — за перемикачем). */
export function useObjectExpenses(objectId: string | undefined) {
  return useQuery({
    queryKey: expenseKeys.byObject(objectId ?? ''),
    enabled: Boolean(objectId),
    queryFn: async (): Promise<Expense[]> => {
      const { data, error } = await db()
        .from('expenses')
        .select('*')
        .eq('object_id', objectId ?? '')
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

/** Загальні витрати бізнесу (без об'єкта). */
export function useGeneralExpenses() {
  return useQuery({
    queryKey: expenseKeys.general,
    queryFn: async (): Promise<Expense[]> => {
      const { data, error } = await db()
        .from('expenses')
        .select('*')
        .is('object_id', null)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

/** Підказки «що саме купили»: попередні назви в цій категорії, найновіші першими, без повторів. */
export function useExpenseTitles(categoryId: string | undefined) {
  return useQuery({
    queryKey: expenseKeys.titles(categoryId ?? ''),
    enabled: Boolean(categoryId),
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await db()
        .from('expenses')
        .select('title')
        .eq('category_id', categoryId ?? '')
        .neq('title', '')
        .order('created_at', { ascending: false })
        .limit(200)
      if (error) throw error
      return uniqueTitles(data.map((r) => r.title))
    },
  })
}

/** Без повторів (без урахування регістру й зайвих пробілів), не більше 30. */
export function uniqueTitles(titles: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of titles) {
    const clean = t.trim().replace(/\s+/g, ' ')
    const key = clean.toLowerCase()
    if (!clean || seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length === 30) break
  }
  return out
}

export function useExpenseHistory(id: string | undefined) {
  return useQuery({
    queryKey: expenseKeys.history(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<HistoryRow[]> => {
      const { data, error } = await db()
        .from('operation_history')
        .select('*')
        .eq('table_name', 'expenses')
        .eq('record_id', id ?? '')
        .order('changed_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

function useInvalidateExpenses() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['expenses'] }),
      qc.invalidateQueries({ queryKey: ['objects'] }),
    ])
}

/** Створити витрату або змінити її в самому записі (історію пише база). */
export function useSaveExpense() {
  const invalidate = useInvalidateExpenses()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: ExpenseInput }) => {
      // amount — рядок «1200.50», щоб не втрачати копійки
      const payload = { ...values, amount: values.amount as unknown as number }
      const { error } = id
        ? await db().from('expenses').update(payload).eq('id', id)
        : await db().from('expenses').insert(payload)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Скасувати витрату: час ставить сервер, запис лишається в історії. */
export function useCancelExpense() {
  const invalidate = useInvalidateExpenses()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await db()
        .from('expenses')
        .update({ cancelled_at: new Date().toISOString(), cancel_reason: reason.trim() })
        .eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** «+ Своя категорія» з форми витрати: додається в кінець списку, повертає id. */
export function useCreateExpenseCategory() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ name, sort }: { name: string; sort: number }): Promise<string> => {
      const { data, error } = await db()
        .from('expense_categories')
        .insert({ name: name.trim(), sort })
        .select('id')
        .single()
      if (error) throw error
      return data.id
    },
    onSettled: () => qc.invalidateQueries({ queryKey: dictKey('expense_categories') }),
  })
}

/** Групи для списку: категорія → нескасовані суми; порядок — як у довіднику категорій. */
export function groupByCategory<T extends Pick<Expense, 'category_id'>>(
  expenses: readonly T[],
  categoryOrder: readonly string[],
): { categoryId: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const e of expenses) {
    const list = groups.get(e.category_id) ?? []
    list.push(e)
    groups.set(e.category_id, list)
  }
  const rank = (id: string) => {
    const i = categoryOrder.indexOf(id)
    return i === -1 ? Number.MAX_SAFE_INTEGER : i
  }
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([categoryId, items]) => ({ categoryId, items }))
}
