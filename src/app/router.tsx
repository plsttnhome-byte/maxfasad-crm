import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { FullScreenLoader } from '@/components/shared/page'
import { ForgotPasswordPage, LoginPage, ResetPasswordPage } from '@/features/auth/auth-pages'
import { RequireAuth } from '@/features/auth/require-auth'
import { ClientPage, ClientsPage } from '@/features/clients/clients-pages'
import { FinancePage } from '@/features/finance/finance-page'
import { HomePage } from '@/features/home/home-page'
import { ObjectPage, ObjectsPage } from '@/features/objects/objects-pages'
import { BackupPage } from '@/features/backup/backup-page'
import { DICTIONARIES } from '@/features/settings/dictionaries'
import { DictionaryPage } from '@/features/settings/dictionary-page'
import {
  CompanySettingsPage,
  MarkupSettingsPage,
  PasswordSettingsPage,
  SettingsPage,
} from '@/features/settings/settings-pages'
import { ItemPage, StockPage } from '@/features/stock/stock-pages'
import { AppLayout } from './layout'

/** Сторінка-взірець дизайн-системи: лише в режимі розробки, у збірку для Макса не потрапляє. */
const StyleGuide = import.meta.env.DEV
  ? lazy(() => import('@/features/dev/style-guide').then((m) => ({ default: m.StyleGuide })))
  : null

export const routes = [
  { path: '/login', element: <LoginPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <HomePage /> },
          { path: 'clients', element: <ClientsPage /> },
          { path: 'clients/:id', element: <ClientPage /> },
          { path: 'objects', element: <ObjectsPage /> },
          { path: 'objects/:id', element: <ObjectPage /> },
          { path: 'stock', element: <StockPage /> },
          { path: 'stock/items/:id', element: <ItemPage /> },
          { path: 'finance', element: <FinancePage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'settings/company', element: <CompanySettingsPage /> },
          { path: 'settings/markup', element: <MarkupSettingsPage /> },
          {
            path: 'settings/categories',
            element: <DictionaryPage config={DICTIONARIES.categories} />,
          },
          { path: 'settings/statuses', element: <DictionaryPage config={DICTIONARIES.statuses} /> },
          { path: 'settings/units', element: <DictionaryPage config={DICTIONARIES.units} /> },
          { path: 'settings/password', element: <PasswordSettingsPage /> },
          { path: 'settings/backup', element: <BackupPage /> },
          ...(StyleGuide
            ? [
                {
                  path: 'dev/ui',
                  element: (
                    <Suspense fallback={<FullScreenLoader />}>
                      <StyleGuide />
                    </Suspense>
                  ),
                },
              ]
            : []),
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]

export const router = createBrowserRouter(routes)
