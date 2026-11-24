import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** Чи задані змінні середовища для підключення до Supabase. */
export const isSupabaseConfigured = Boolean(url && anonKey)

export type Db = SupabaseClient<Database>

/**
 * Клієнт Supabase. `null`, якщо змінні не задані — інтерфейс показує зрозуміле повідомлення
 * замість падіння. У фронтенді використовується ЛИШЕ anon-ключ.
 */
export const supabase: Db | null =
  url && anonKey
    ? createClient<Database>(url, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
    : null

/** Клієнт для запитів; кидає зрозумілу помилку, якщо Supabase не налаштовано. */
export function db(): Db {
  if (!supabase) throw new Error('Supabase не налаштовано: заповніть .env.local')
  return supabase
}

/** Перевіряє, що сервіс авторизації Supabase відповідає (без доступу до таблиць). */
export async function checkSupabaseConnection(): Promise<boolean> {
  if (!url || !anonKey) return false
  try {
    const res = await fetch(`${url}/auth/v1/health`, { headers: { apikey: anonKey } })
    return res.ok
  } catch {
    return false
  }
}
