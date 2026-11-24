/** Показується, якщо в середовищі не задані змінні Supabase. */
export function NotConfigured() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="max-w-sm rounded-2xl border p-6 text-sm">
        <h1 className="mb-2 text-lg font-semibold">MaxFasad CRM не налаштовано</h1>
        <p className="text-muted-foreground">
          Не задані VITE_SUPABASE_URL і VITE_SUPABASE_ANON_KEY. Локально — заповніть .env.local, на
          Vercel — Environment Variables.
        </p>
      </div>
    </main>
  )
}
