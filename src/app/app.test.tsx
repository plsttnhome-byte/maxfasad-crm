import type { Session } from '@supabase/supabase-js'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthState } from './auth-context'
import { routes } from './router'

const rpc = vi.fn()
const signInWithPassword = vi.fn()

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: null,
  db: () => ({
    rpc,
    auth: { signInWithPassword, signOut: vi.fn().mockResolvedValue({ error: null }) },
  }),
}))

const session = { user: { id: 'user-1' } } as unknown as Session

function renderApp(path: string, auth: Partial<AuthState> = {}) {
  const value: AuthState = {
    session: null,
    loading: false,
    recovery: false,
    finishRecovery: () => {},
    ...auth,
  }
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={value}>
        <RouterProvider router={router} />
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  return router
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: false, error: null })
  signInWithPassword.mockReset()
})

describe('доступ без входу', () => {
  it.each(['/', '/clients', '/settings', '/settings/categories'])(
    '%s перенаправляє на вхід',
    async (path) => {
      const router = renderApp(path)
      expect(await screen.findByRole('heading', { name: 'Вхід' })).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/login')
      expect(rpc).not.toHaveBeenCalled()
    },
  )

  it('після відновлення пароля веде на сторінку нового пароля', async () => {
    const router = renderApp('/', { session, recovery: true })
    expect(await screen.findByRole('heading', { name: 'Новий пароль' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/reset-password')
  })
})

describe('вхід', () => {
  it('показує помилки порожньої форми й не надсилає її', async () => {
    renderApp('/login')
    fireEvent.click(await screen.findByRole('button', { name: 'Увійти' }))
    expect(await screen.findByText('Вкажіть email')).toBeInTheDocument()
    expect(screen.getByText('Вкажіть пароль')).toBeInTheDocument()
    expect(signInWithPassword).not.toHaveBeenCalled()
  })

  it('показує зрозуміле повідомлення при невірному паролі', async () => {
    signInWithPassword.mockResolvedValue({
      error: { code: 'invalid_credentials', message: 'Invalid login credentials' },
    })
    renderApp('/login')
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'max@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'wrong-pass' } })
    fireEvent.click(screen.getByRole('button', { name: 'Увійти' }))
    expect(await screen.findByText('Невірний email або пароль.')).toBeInTheDocument()
    expect(signInWithPassword).toHaveBeenCalledWith({
      email: 'max@example.com',
      password: 'wrong-pass',
    })
  })
})

describe('каркас після входу', () => {
  it('один раз готує стартові дані й показує навігацію', async () => {
    renderApp('/', { session })
    expect(await screen.findByRole('heading', { name: 'Головна' })).toBeInTheDocument()
    expect(rpc).toHaveBeenCalledWith('ensure_starter_data')
    expect(rpc).toHaveBeenCalledTimes(1)

    const bottom = screen.getByRole('navigation', { name: 'Основна навігація' })
    const labels = within(bottom)
      .getAllByRole('link')
      .map((link) => link.textContent)
    expect(labels).toEqual(['Головна', "Об'єкти", 'Склад', 'Фінанси'])
    expect(within(bottom).getByRole('button', { name: 'Додати' })).toBeInTheDocument()
  })

  it("кнопка [+] показує п'ять швидких дій", async () => {
    renderApp('/', { session })
    const bottom = await screen.findByRole('navigation', { name: 'Основна навігація' })
    fireEvent.click(within(bottom).getByRole('button', { name: 'Додати' }))
    const dialog = await screen.findByRole('dialog')
    for (const label of ['Оплата', 'Витрата', 'Продаж', "Використано на об'єкті", 'Закупівля']) {
      expect(within(dialog).getByText(label)).toBeInTheDocument()
    }
  })

  it('показує помилку стартових даних і дає повторити', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'x', message: 'boom' } })
    renderApp('/', { session })
    expect(await screen.findByText('Щось пішло не так. Спробуйте ще раз.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Спробувати ще раз' }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Головна' })).toBeInTheDocument(),
    )
  })
})
