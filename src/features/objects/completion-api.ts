import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { type Correction, correctionsFrom } from '@/lib/calc/corrections'
import { formatMoney, formatQty } from '@/lib/format'
import { db } from '@/lib/supabase'
import { expenseCategoryLabel, useObjectExpenses } from '../expenses/api'
import { useDictionary } from '../settings/api'
import { useObjectUsages } from '../stock/api'
import type { ObjectRow } from './api'

/** Завершити об'єкт — лише функцією `complete_object` (база фіксує фінальний результат). */
export function useCompleteObject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (objectId: string) => {
      const { error } = await db().rpc('complete_object', { p_object_id: objectId })
      if (error) throw error
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['objects'] }),
        qc.invalidateQueries({ queryKey: ['expenses'] }),
        qc.invalidateQueries({ queryKey: ['stock'] }),
      ]),
  })
}

export type CorrectionRow = Correction & { title: string; detail: string }

/** Виправлення завершеного об'єкта: з operation_history витрат і матеріалів цього об'єкта. */
export function useObjectCorrections(o: Pick<ObjectRow, 'id' | 'completed_at'>) {
  const expenses = useObjectExpenses(o.completed_at ? o.id : undefined)
  const usages = useObjectUsages(o.completed_at ? o.id : undefined)
  const categories = useDictionary('expense_categories')
  const ids = [...(expenses.data ?? []).map((e) => e.id), ...(usages.data ?? []).map((u) => u.id)]

  const history = useQuery({
    queryKey: ['objects', 'corrections', o.id, o.completed_at, ids.join(',')],
    enabled: Boolean(o.completed_at) && expenses.isSuccess && usages.isSuccess,
    queryFn: async () => {
      if (ids.length === 0) return []
      const { data, error } = await db()
        .from('operation_history')
        .select('*')
        .in('table_name', ['expenses', 'usages'])
        .in('record_id', ids)
        .gt('changed_at', o.completed_at ?? '')
        .order('changed_at', { ascending: true })
      if (error) throw error
      return data
    },
  })

  const rows = useMemo<CorrectionRow[]>(() => {
    const byCategory = new Map((categories.data ?? []).map((c) => [c.id, c]))
    const expenseById = new Map((expenses.data ?? []).map((e) => [e.id, e]))
    const usageById = new Map((usages.data ?? []).map((u) => [u.id, u]))
    return correctionsFrom(history.data ?? [], o.id, o.completed_at).map((c) => {
      if (c.table === 'expenses') {
        const e = expenseById.get(c.recordId)
        const title = e
          ? [expenseCategoryLabel(e, byCategory), e.title].filter(Boolean).join(' · ')
          : 'Витрата'
        const detail =
          c.action === 'cancel'
            ? `витрату ${formatMoney(c.before)} скасовано`
            : `сума ${formatMoney(c.before)} → ${formatMoney(c.after)}`
        return { ...c, title, detail }
      }
      const u = usageById.get(c.recordId)
      const title = u?.item?.name ?? 'Матеріал'
      const detail =
        c.action === 'cancel'
          ? `матеріал ${u ? `${formatQty(u.qty)} ${u.item?.unit?.name ?? ''} ` : ''}скасовано`
          : `собівартість ${formatMoney(c.before)} → ${formatMoney(c.after)}`
      return { ...c, title, detail }
    })
  }, [history.data, expenses.data, usages.data, categories.data, o.id, o.completed_at])

  return {
    rows,
    total: rows.reduce((s, r) => s + r.amount, 0),
    isPending:
      Boolean(o.completed_at) && (history.isPending || expenses.isPending || usages.isPending),
  }
}
