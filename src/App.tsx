import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatMoney } from '@/lib/format'
import { checkSupabaseConnection, isSupabaseConfigured } from '@/lib/supabase'

/** Тимчасова сторінка етапу 0: перевірка, що основа проєкту працює. */
export default function App() {
  const connection = useQuery({
    queryKey: ['supabase-health'],
    queryFn: checkSupabaseConnection,
    enabled: isSupabaseConfigured,
  })

  let status: { text: string; tone: string }
  if (!isSupabaseConfigured) {
    status = { text: 'не налаштовано (заповніть .env.local)', tone: 'text-amber-600' }
  } else if (connection.isPending) {
    status = { text: 'перевіряю…', tone: 'text-muted-foreground' }
  } else if (connection.data) {
    status = { text: "з'єднання є", tone: 'text-green-700' }
  } else {
    status = { text: "немає з'єднання", tone: 'text-destructive' }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">MaxFasad CRM</CardTitle>
          <CardDescription>Етап 0 — основа проєкту</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            Supabase: <span className={`font-medium ${status.tone}`}>{status.text}</span>
          </p>
          <p className="text-muted-foreground">
            Перевірка формату: <span className="text-foreground">{formatMoney(10_000_000)}</span>
          </p>
        </CardContent>
      </Card>
    </main>
  )
}
