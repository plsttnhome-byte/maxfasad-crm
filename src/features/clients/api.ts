import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { db } from '@/lib/supabase'

export type Client = Tables<'clients'>
export type ClientInput = Pick<Client, 'name' | 'phone' | 'phone_extra' | 'address' | 'notes'>

export const clientKeys = {
  all: ['clients'] as const,
  one: (id: string) => ['clients', id] as const,
}

/** Усі клієнти (разом з архівом) — їх небагато, фільтруємо в інтерфейсі. */
export function useClients() {
  return useQuery({
    queryKey: clientKeys.all,
    queryFn: async (): Promise<Client[]> => {
      const { data, error } = await db().from('clients').select('*').order('name')
      if (error) throw error
      return data
    },
  })
}

export function useClient(id: string | undefined) {
  return useQuery({
    queryKey: clientKeys.one(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<Client | null> => {
      const { data, error } = await db()
        .from('clients')
        .select('*')
        .eq('id', id ?? '')
        .maybeSingle()
      if (error) throw error
      return data
    },
  })
}

function useInvalidateClients() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: clientKeys.all }),
      qc.invalidateQueries({ queryKey: ['objects'] }),
    ])
}

/** Створити або змінити клієнта. Повертає id. */
export function useSaveClient() {
  const invalidate = useInvalidateClients()
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: ClientInput }): Promise<string> => {
      if (id) {
        const { error } = await db().from('clients').update(values).eq('id', id)
        if (error) throw error
        return id
      }
      const { data, error } = await db().from('clients').insert(values).select('id').single()
      if (error) throw error
      return data.id
    },
    onSettled: invalidate,
  })
}

export function useSetClientArchived() {
  const invalidate = useInvalidateClients()
  return useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const { error } = await db()
        .from('clients')
        .update({ archived_at: archived ? new Date().toISOString() : null })
        .eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}
