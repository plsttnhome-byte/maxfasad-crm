import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { StockEffectsProvider } from '@/components/shared/stock-effects'
import { Toaster } from '@/components/ui/sonner'

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => {
    const client: QueryClient = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
      },
      // Фінанси й Головна — це суми всіх операцій: після будь-якої зміни перечитати їх.
      mutationCache: new MutationCache({
        onSettled: () => client.invalidateQueries({ queryKey: ['finance'] }),
      }),
    })
    return client
  })

  return (
    <QueryClientProvider client={queryClient}>
      {/* перед збереженням складу — «що зміниться в собівартості інших записів» */}
      <StockEffectsProvider>{children}</StockEffectsProvider>
      <Toaster position="top-center" richColors />
    </QueryClientProvider>
  )
}
