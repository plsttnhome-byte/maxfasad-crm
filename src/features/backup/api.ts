import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { db } from '@/lib/supabase'

const backupKey = ['backup-state'] as const

export interface BackupState {
  last_backup_at: string | null
  created_at: string
}

/** Дата останньої копії (і початку роботи — для першого нагадування). */
export function useBackupState() {
  return useQuery({
    queryKey: backupKey,
    queryFn: async (): Promise<BackupState> => {
      const { data, error } = await db()
        .from('app_settings')
        .select('last_backup_at, created_at')
        .single()
      if (error) throw error
      return data
    },
  })
}

/** Запам'ятати, що копію щойно завантажено. */
export function useMarkBackupDone() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (at: string) => {
      const { data: auth } = await db().auth.getUser()
      const userId = auth.user?.id
      if (!userId) throw new Error('Потрібно увійти')
      const { error } = await db()
        .from('app_settings')
        .update({ last_backup_at: at })
        .eq('owner_id', userId)
      if (error) throw error
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: backupKey }),
  })
}
