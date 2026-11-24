import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/errors'
import { db } from '@/lib/supabase'

/** Вихід: завершує сесію, очищає кеш даних і повертає на сторінку входу. */
export function useSignOut() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return async () => {
    const { error } = await db().auth.signOut()
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    queryClient.clear()
    void navigate('/login', { replace: true })
  }
}
