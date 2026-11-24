import type { Session } from '@supabase/supabase-js'
import { createContext, useContext } from 'react'

export type AuthState = {
  session: Session | null
  /** Сесію ще не прочитано зі сховища браузера. */
  loading: boolean
  /** Користувач прийшов за посиланням «Забули пароль» і має задати новий пароль. */
  recovery: boolean
  finishRecovery: () => void
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth потрібно використовувати всередині AuthProvider')
  return ctx
}
