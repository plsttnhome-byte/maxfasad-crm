import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { db } from '@/lib/supabase'

export type Payment = Tables<'client_payments'>
export type HistoryRow = Tables<'operation_history'>
export type PaymentInput = { object_id: string; date: string; amount: string; comment: string }

export const paymentKeys = {
  byObject: (objectId: string) => ['payments', 'object', objectId] as const,
  history: (id: string) => ['payments', 'history', id] as const,
}

/** Оплати об'єкта, разом зі скасованими (у списку їх можна показати перемикачем). */
export function useObjectPayments(objectId: string | undefined) {
  return useQuery({
    queryKey: paymentKeys.byObject(objectId ?? ''),
    enabled: Boolean(objectId),
    queryFn: async (): Promise<Payment[]> => {
      const { data, error } = await db()
        .from('client_payments')
        .select('*')
        .eq('object_id', objectId ?? '')
        .order('date', { ascending: true })
        .order('created_at', { ascending: true })
      if (error) throw error
      return data
    },
  })
}

export function usePaymentHistory(id: string | undefined) {
  return useQuery({
    queryKey: paymentKeys.history(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<HistoryRow[]> => {
      const { data, error } = await db()
        .from('operation_history')
        .select('*')
        .eq('table_name', 'client_payments')
        .eq('record_id', id ?? '')
        .order('changed_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

function useInvalidatePayments() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['payments'] }),
      qc.invalidateQueries({ queryKey: ['objects'] }),
    ])
}

/** Створити оплату або змінити її в самому записі (історію пише база). */
export function useSavePayment() {
  const invalidate = useInvalidatePayments()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: PaymentInput }) => {
      const payload = { ...values, amount: values.amount as unknown as number }
      const { error } = id
        ? await db().from('client_payments').update(payload).eq('id', id)
        : await db().from('client_payments').insert(payload)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Скасувати оплату: час ставить сервер, запис лишається в історії. */
export function useCancelPayment() {
  const invalidate = useInvalidatePayments()
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await db()
        .from('client_payments')
        .update({ cancelled_at: new Date().toISOString(), cancel_reason: reason.trim() })
        .eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Підпис типу оплати: перша нескасована — «Аванс». */
export function paymentLabels(payments: readonly Payment[]): Map<string, string> {
  const labels = new Map<string, string>()
  const first = payments.find((p) => !p.cancelled_at)
  if (first) labels.set(first.id, 'Аванс')
  return labels
}
