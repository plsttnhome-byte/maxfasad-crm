import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { db } from '@/lib/supabase'

export type ObjectRow = Tables<'objects'>
export type ObjectSummary = Tables<'v_object_summary'>
export type ObjectInput = {
  /** `null` — об'єкт без клієнта (міграція 20261130183804). */
  client_id: string | null
  address: string
  name: string
  work_notes: string
  facade_area_m2: number | null
  price: string | null
  start_date: string | null
  status_id: string | null
}

export const objectKeys = {
  summaries: ['objects', 'summaries'] as const,
  one: (id: string) => ['objects', id] as const,
}

/** Підсумки всіх об'єктів (оплачено, залишилось) з переглядом v_object_summary. */
export function useObjectSummaries() {
  return useQuery({
    queryKey: objectKeys.summaries,
    queryFn: async (): Promise<ObjectSummary[]> => {
      const { data, error } = await db()
        .from('v_object_summary')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

export function useObject(id: string | undefined) {
  return useQuery({
    queryKey: objectKeys.one(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<ObjectRow | null> => {
      const { data, error } = await db()
        .from('objects')
        .select('*')
        .eq('id', id ?? '')
        .maybeSingle()
      if (error) throw error
      return data
    },
  })
}

function useInvalidateObjects() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['objects'] })
}

export function useSaveObject() {
  const invalidate = useInvalidateObjects()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: ObjectInput }): Promise<string> => {
      // price — рядок «1200.50», щоб не втрачати копійки
      const payload = { ...values, price: values.price as unknown as number | null }
      if (id) {
        const { error } = await db().from('objects').update(payload).eq('id', id)
        if (error) throw error
        return id
      }
      const { data, error } = await db().from('objects').insert(payload).select('id').single()
      if (error) throw error
      return data.id
    },
    onSettled: invalidate,
  })
}

export function useSetObjectArchived() {
  const invalidate = useInvalidateObjects()
  return useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const { error } = await db()
        .from('objects')
        .update({ archived_at: archived ? new Date().toISOString() : null })
        .eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

/** Підпис об'єкта у списках вибору: «адреса · клієнт»; без клієнта — лише адреса (без зайвого «·»). */
export function objectLabel(o: { address: string | null; client_name: string | null }): string {
  return [o.address, o.client_name].filter(Boolean).join(' · ')
}

/** Стан для списків: активний, завершений, архів. */
export type ObjectState = 'active' | 'completed' | 'archived'
export function objectState(o: {
  archived_at: string | null
  completed_at: string | null
}): ObjectState {
  if (o.archived_at) return 'archived'
  if (o.completed_at) return 'completed'
  return 'active'
}
