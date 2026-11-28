import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { type Op, toOp } from '@/lib/calc/finance'
import { formatMoney } from '@/lib/format'
import { db } from '@/lib/supabase'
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

export type CorrectionRow = {
  id: string
  title: string
  detail: string
  /** Київська дата зміни, `YYYY-MM-DD`. */
  kyivDate: string
  source: 'user' | 'recost'
  /** Виправлення прибутку: старе − нове (копійки). */
  amount: number
}

/**
 * Виправлення завершеного об'єкта — рядки «correction» з v_operations: та сама формула, що й у
 * фінансах (одне місце розрахунку, міграція 20261127151554).
 */
export function useObjectCorrections(o: Pick<ObjectRow, 'id' | 'completed_at'>) {
  const query = useQuery({
    queryKey: ['finance', 'corrections', o.id, o.completed_at],
    enabled: Boolean(o.completed_at),
    queryFn: async (): Promise<Op[]> => {
      const { data, error } = await db()
        .from('v_operations')
        .select('*')
        .eq('kind', 'correction')
        .eq('object_id', o.id)
        .order('happened_at', { ascending: true })
      if (error) throw error
      return data.map(toOp)
    },
  })

  const rows = useMemo<CorrectionRow[]>(
    () =>
      (query.data ?? []).map((c) => {
        const isExpense = c.sourceTable === 'expenses'
        const title = isExpense ? (c.categoryName ?? 'Витрата') : (c.itemName ?? 'Матеріал')
        const before = formatMoney(c.oldValue ?? 0)
        const detail =
          c.newValue === null
            ? `${isExpense ? 'витрату' : 'матеріал'} ${before} скасовано`
            : `${isExpense ? 'сума' : 'собівартість'} ${before} → ${formatMoney(c.newValue)}`
        return {
          id: c.id,
          title,
          detail,
          kyivDate: c.date,
          source: c.title === 'recost' ? 'recost' : 'user',
          amount: c.profit,
        }
      }),
    [query.data],
  )

  return {
    rows,
    total: rows.reduce((s, r) => s + r.amount, 0),
    isPending: Boolean(o.completed_at) && query.isPending,
  }
}
