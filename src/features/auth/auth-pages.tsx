import { zodResolver } from '@hookform/resolvers/zod'
import { useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { useAuth } from '@/app/auth-context'
import { BRAND_ICON as Brand } from '@/app/nav'
import { FullScreenLoader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { db } from '@/lib/supabase'
import { emailRule, loginSchema, newPasswordSchema } from './schemas'

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-sm rounded-2xl border bg-background p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-2 text-lg font-semibold">
          <Brand className="size-6 text-primary" />
          MaxFasad CRM
        </div>
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </main>
  )
}

export function LoginPage() {
  const { session, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/'
  const form = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  })

  if (loading) return <FullScreenLoader />
  if (session) return <Navigate to={from} replace />

  const onSubmit = form.handleSubmit(async (values) => {
    const { error } = await db().auth.signInWithPassword(values)
    if (error) {
      form.setError('root', { message: errorMessage(error) })
      return
    }
    void navigate(from, { replace: true })
  })

  const { errors, isSubmitting } = form.formState
  return (
    <AuthCard title="Вхід">
      <form onSubmit={onSubmit} noValidate>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.email)}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              className="h-11"
              {...form.register('email')}
            />
            <FieldError errors={[errors.email]} />
          </Field>
          <Field data-invalid={Boolean(errors.password)}>
            <FieldLabel htmlFor="password">Пароль</FieldLabel>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              className="h-11"
              {...form.register('password')}
            />
            <FieldError errors={[errors.password]} />
          </Field>
          <FieldError errors={[errors.root]} />
          <Button type="submit" className="h-11 w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Входжу…' : 'Увійти'}
          </Button>
          <Link
            to="/forgot-password"
            className="text-center text-sm text-muted-foreground hover:text-foreground"
          >
            Забули пароль?
          </Link>
        </FieldGroup>
      </form>
    </AuthCard>
  )
}

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false)
  const form = useForm<{ email: string }>({
    resolver: zodResolver(z.object({ email: emailRule })),
    defaultValues: { email: '' },
  })

  const onSubmit = form.handleSubmit(async ({ email: address }) => {
    const { error } = await db().auth.resetPasswordForEmail(address, {
      redirectTo: window.location.origin,
    })
    if (error) {
      form.setError('root', { message: errorMessage(error) })
      return
    }
    setSent(true)
  })

  const { errors, isSubmitting } = form.formState
  return (
    <AuthCard title="Відновлення пароля">
      {sent ? (
        <p className="text-sm">
          Якщо такий email зареєстровано, ми надіслали на нього лист із посиланням. Відкрийте його
          на цьому пристрої й задайте новий пароль.
        </p>
      ) : (
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <Field data-invalid={Boolean(errors.email)}>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                className="h-11"
                {...form.register('email')}
              />
              <FieldError errors={[errors.email, errors.root]} />
            </Field>
            <Button type="submit" className="h-11 w-full" disabled={isSubmitting}>
              Надіслати посилання
            </Button>
          </FieldGroup>
        </form>
      )}
      <Link
        to="/login"
        className="mt-4 block text-center text-sm text-muted-foreground hover:text-foreground"
      >
        Повернутися до входу
      </Link>
    </AuthCard>
  )
}

/** Новий пароль після переходу за посиланням із листа. */
export function ResetPasswordPage() {
  const { session, loading, finishRecovery } = useAuth()
  const navigate = useNavigate()

  if (loading) return <FullScreenLoader />
  if (!session) {
    return (
      <AuthCard title="Посилання недійсне">
        <p className="text-sm">Посилання застаріло або вже використане. Запросіть нове.</p>
        <Button asChild className="mt-4 h-11 w-full">
          <Link to="/forgot-password">Надіслати нове посилання</Link>
        </Button>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Новий пароль">
      <NewPasswordForm
        submitLabel="Зберегти пароль"
        onDone={() => {
          finishRecovery()
          toast.success('Пароль змінено')
          void navigate('/', { replace: true })
        }}
      />
    </AuthCard>
  )
}

/** Форма нового пароля — спільна для відновлення і для Налаштувань. */
export function NewPasswordForm({
  submitLabel,
  onDone,
}: {
  submitLabel: string
  onDone: () => void
}) {
  const form = useForm<z.infer<typeof newPasswordSchema>>({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: '', repeat: '' },
  })

  const onSubmit = form.handleSubmit(async ({ password }) => {
    const { error } = await db().auth.updateUser({ password })
    if (error) {
      form.setError('root', { message: errorMessage(error) })
      return
    }
    form.reset()
    onDone()
  })

  const { errors, isSubmitting } = form.formState
  return (
    <form onSubmit={onSubmit} noValidate>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.password)}>
          <FieldLabel htmlFor="new-password">Новий пароль</FieldLabel>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            className="h-11"
            {...form.register('password')}
          />
          <FieldError errors={[errors.password]} />
        </Field>
        <Field data-invalid={Boolean(errors.repeat)}>
          <FieldLabel htmlFor="repeat-password">Повторіть пароль</FieldLabel>
          <Input
            id="repeat-password"
            type="password"
            autoComplete="new-password"
            className="h-11"
            {...form.register('repeat')}
          />
          <FieldError errors={[errors.repeat, errors.root]} />
        </Field>
        <Button type="submit" className="h-11 w-full" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </FieldGroup>
    </form>
  )
}
