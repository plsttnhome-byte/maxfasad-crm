import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { type Op, toOp } from '@/lib/calc/finance'
import { formatMoney } from '@/lib/format'
import { db } from '@/lib/supabase'
import type { ObjectRow } from './api'

/**
 * Завершити об'єкт — лише функцією `complete_object` (база фіксує фінальний результат до копійки).
 * `percents` — відсотки записів, змінені у вікні завершення: { id запису: відсоток }; решта — як у
 * записах.
 */
export function useCompleteObject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      objectId,
      percents,
    }: {
      objectId: string
      /** { id запису: { percent } | { price } } — змінене у вікні. */
      percents?: Record<string, { percent: number } | { price: number }>
    }) => {
      const { error } = await db().rpc(
        'complete_object',
        percents === undefined
          ? { p_object_id: objectId }
          : { p_object_id: objectId, p_percents: percents },
      )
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

/**
 * Виправити загальну суму завершеного об'єкта — лише функцією `correct_completed_price`:
 * фінальний знімок не змінюється, різниця йде у виправлення місяця зміни (одне місце розрахунку).
 */
export function useCorrectCompletedPrice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ objectId, price }: { objectId: string; price: number }) => {
      const { error } = await db().rpc('correct_completed_price', {
        p_object_id: objectId,
        p_new_price: price,
      })
      if (error) throw error
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['objects'] }),
        qc.invalidateQueries({ queryKey: ['finance'] }),
      ]),
  })
}

export type CorrectionRow = {
  id: string
  /** Що виправлено: загальна сума, матеріали чи інша витрата. */
  target: 'price' | 'materials' | 'expenses'
  title: string
  detail: string
  /** Київська дата зміни, `YYYY-MM-DD`. */
  kyivDate: string
  source: 'user' | 'recost'
  /** Виправлення прибутку (копійки): для витрат — старе − нове, для загальної суми — нове − старе. */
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
        if (c.sourceTable === 'objects') {
          return {
            id: c.id,
            target: 'price' as const,
            title: 'Загальна сума',
            detail: `${formatMoney(c.oldValue ?? 0)} → ${formatMoney(c.newValue ?? 0)}`,
            kyivDate: c.date,
            source: 'user' as const,
            amount: c.profit,
          }
        }
        const isExpense = c.sourceTable === 'expenses'
        const title = isExpense ? (c.categoryName ?? 'Витрата') : (c.itemName ?? 'Матеріал')
        const before = formatMoney(c.oldValue ?? 0)
        const detail =
          c.newValue === null
            ? `${isExpense ? 'витрату' : 'матеріал'} ${before} скасовано`
            : `${isExpense ? 'сума' : 'собівартість'} ${before} → ${formatMoney(c.newValue)}`
        return {
          id: c.id,
          target: isExpense ? ('expenses' as const) : ('materials' as const),
          title,
          detail,
          kyivDate: c.date,
          source: c.title === 'recost' ? 'recost' : 'user',
          amount: c.profit,
        }
      }),
    [query.data],
  )

  const sumOf = (t: CorrectionRow['target']) =>
    rows.filter((r) => r.target === t).reduce((s, r) => s + r.amount, 0)
  return {
    rows,
    total: rows.reduce((s, r) => s + r.amount, 0),
    /** Σ виправлень прибутку за типом (ціна: нове − старе; витрати: старе − нове). */
    byTarget: { price: sumOf('price'), materials: sumOf('materials'), expenses: sumOf('expenses') },
    isPending: Boolean(o.completed_at) && query.isPending,
  }
}
