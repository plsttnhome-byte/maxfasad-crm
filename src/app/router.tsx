import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { FullScreenLoader, StagePlaceholder } from '@/components/shared/page'
import { ForgotPasswordPage, LoginPage, ResetPasswordPage } from '@/features/auth/auth-pages'
import { RequireAuth } from '@/features/auth/require-auth'
import { ClientPage, ClientsPage } from '@/features/clients/clients-pages'
import { HomePage } from '@/features/home/home-page'
import { ObjectPage, ObjectsPage } from '@/features/objects/objects-pages'
import { DICTIONARIES } from '@/features/settings/dictionaries'
import { DictionaryPage } from '@/features/settings/dictionary-page'
import {
  CompanySettingsPage,
  PasswordSettingsPage,
  SettingsPage,
} from '@/features/settings/settings-pages'
import { AppLayout } from './layout'
import { NAV } from './nav'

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
          {
            path: 'stock',
            element: (
              <StagePlaceholder
                title="Склад"
                icon={NAV.stock.icon}
                stage={4}
                items={['Товари, закупівлі, історія', "Використання на об'єктах"]}
              />
            ),
          },
          {
            path: 'finance',
            element: (
              <StagePlaceholder
                title="Фінанси"
                icon={NAV.finance.icon}
                stage={8}
                items={['Огляд: гроші, склад, прибуток', 'Єдиний список операцій, CSV']}
              />
            ),
          },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'settings/company', element: <CompanySettingsPage /> },
          {
            path: 'settings/categories',
            element: <DictionaryPage config={DICTIONARIES.categories} />,
          },
          { path: 'settings/statuses', element: <DictionaryPage config={DICTIONARIES.statuses} /> },
          { path: 'settings/units', element: <DictionaryPage config={DICTIONARIES.units} /> },
          { path: 'settings/password', element: <PasswordSettingsPage /> },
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
