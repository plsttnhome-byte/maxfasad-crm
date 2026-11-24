import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import './index.css'
import { AuthProvider } from './app/auth.tsx'
import { Providers } from './app/providers.tsx'
import { router } from './app/router.tsx'
import { NotConfigured } from './app/not-configured.tsx'
import { isSupabaseConfigured } from './lib/supabase.ts'

const root = document.getElementById('root')
if (!root) throw new Error('Не знайдено елемент #root')

createRoot(root).render(
  <StrictMode>
    <Providers>
      {isSupabaseConfigured ? (
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      ) : (
        <NotConfigured />
      )}
    </Providers>
  </StrictMode>,
)
