import { zodResolver } from '@hookform/resolvers/zod'
import {
  Building,
  ChevronRight,
  DatabaseBackup,
  KeyRound,
  ListChecks,
  LogOut,
  Ruler,
  Tags,
} from 'lucide-react'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { useSignOut } from '@/app/use-sign-out'
import { PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { NewPasswordForm } from '../auth/auth-pages'
import { useCompanySettings, useSaveCompanySettings } from './api'

const LINKS = [
  { to: '/settings/company', label: 'Компанія', hint: 'Назва й телефон', icon: Building },
  {
    to: '/settings/categories',
    label: 'Категорії витрат',
    hint: 'Додати, сховати, порядок',
    icon: Tags,
  },
  {
    to: '/settings/statuses',
    label: "Статуси об'єктів",
    hint: "Етапи роботи з об'єктом",
    icon: ListChecks,
  },
  { to: '/settings/units', label: 'Одиниці виміру', hint: 'шт, м², відро…', icon: Ruler },
  { to: '/settings/password', label: 'Пароль', hint: 'Змінити пароль входу', icon: KeyRound },
]

export function SettingsPage() {
  const signOut = useSignOut()
  return (
    <div>
      <PageHeader title="Налаштування" />
      <ul className="divide-y rounded-xl border bg-background">
        {LINKS.map(({ to, label, hint, icon: Icon }) => (
          <li key={to}>
            <Link to={to} className="flex items-center gap-3 px-3 py-3 hover:bg-muted/50">
              <Icon className="size-5 text-primary" />
              <span className="flex-1">
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
        <li className="flex items-center gap-3 px-3 py-3 opacity-60">
          <DatabaseBackup className="size-5" />
          <span className="flex-1">
            <span className="block text-sm font-medium">Резервна копія</span>
            <span className="block text-xs text-muted-foreground">З'явиться на етапі 9</span>
          </span>
        </li>
      </ul>
      <Button variant="outline" className="mt-4 h-11 w-full md:w-auto" onClick={signOut}>
        <LogOut /> Вийти
      </Button>
    </div>
  )
}

const companySchema = z.object({
  company_name: z.string().trim().max(200, 'Не більше 200 символів'),
  phone: z
    .string()
    .trim()
    .max(50, 'Не більше 50 символів')
    .regex(/^[\d\s()+-]*$/, 'Лише цифри, пробіли, +, -, ( )'),
})

export function CompanySettingsPage() {
  const query = useCompanySettings()
  const save = useSaveCompanySettings()
  const form = useForm<z.infer<typeof companySchema>>({
    resolver: zodResolver(companySchema),
    defaultValues: { company_name: '', phone: '' },
  })

  const { reset } = form
  useEffect(() => {
    if (query.data) reset({ company_name: query.data.company_name, phone: query.data.phone })
  }, [query.data, reset])

  const onSubmit = form.handleSubmit((values) =>
    save.mutateAsync(values).then(
      () => toast.success('Збережено'),
      (error: unknown) => form.setError('root', { message: errorMessage(error) }),
    ),
  )

  const { errors, isSubmitting, isDirty } = form.formState
  return (
    <div>
      <PageHeader title="Компанія" back={{ to: '/settings', label: 'Налаштування' }} />
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(query.error)}
        </p>
      ) : (
        <form onSubmit={onSubmit} noValidate className="rounded-xl border bg-background p-4">
          <FieldGroup>
            <Field data-invalid={Boolean(errors.company_name)}>
              <FieldLabel htmlFor="company_name">Назва компанії</FieldLabel>
              <Input
                id="company_name"
                className="h-11"
                disabled={query.isPending}
                {...form.register('company_name')}
              />
              <FieldError errors={[errors.company_name]} />
            </Field>
            <Field data-invalid={Boolean(errors.phone)}>
              <FieldLabel htmlFor="phone">Телефон</FieldLabel>
              <Input
                id="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="h-11"
                disabled={query.isPending}
                {...form.register('phone')}
              />
              <FieldError errors={[errors.phone]} />
              <FieldDescription>
                Назва й телефон з'являться в надрукованому кошторисі.
              </FieldDescription>
            </Field>
            <FieldError errors={[errors.root]} />
            <Button
              type="submit"
              className="h-11 w-full md:w-auto"
              disabled={isSubmitting || !isDirty}
            >
              Зберегти
            </Button>
          </FieldGroup>
        </form>
      )}
    </div>
  )
}

export function PasswordSettingsPage() {
  return (
    <div>
      <PageHeader title="Пароль" back={{ to: '/settings', label: 'Налаштування' }} />
      <div className="rounded-xl border bg-background p-4">
        <NewPasswordForm
          submitLabel="Змінити пароль"
          onDone={() => toast.success('Пароль змінено')}
        />
      </div>
    </div>
  )
}
