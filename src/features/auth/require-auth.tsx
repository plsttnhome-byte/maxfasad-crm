import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '@/app/auth-context'
import { FullScreenLoader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/errors'
import { db } from '@/lib/supabase'
import { cleanupOrphanPhotos } from '../photos/api'

/**
 * Пропускає далі лише авторизованого користувача. Перед першим показом CRM один раз
 * викликає ensure_starter_data() (повторні виклики нічого не створюють).
 */
export function RequireAuth() {
  const { session, loading, recovery } = useAuth()
  const location = useLocation()
  const userId = session?.user.id

  const starter = useQuery({
    queryKey: ['starter-data', userId],
    enabled: Boolean(userId) && !recovery,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await db().rpc('ensure_starter_data')
      if (error) throw error
      return data
    },
  })

  // Раз на добу прибрати файли фото без запису (збої завантаження чи видалення). Тихо.
  const ready = starter.isSuccess
  useEffect(() => {
    if (ready) void cleanupOrphanPhotos().catch(() => 0)
  }, [ready])

  if (loading) return <FullScreenLoader />
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (recovery) return <Navigate to="/reset-password" replace />
  if (starter.isPending) return <FullScreenLoader text="Готую CRM…" />
  if (starter.isError) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-4 text-center">
        <p className="text-sm">{errorMessage(starter.error)}</p>
        <Button size="lg" onClick={() => void starter.refetch()}>
          Спробувати ще раз
        </Button>
      </div>
    )
  }
  return <Outlet />
}
