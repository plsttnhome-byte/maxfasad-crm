import { zodResolver } from '@hookform/resolvers/zod'
import {
  Building,
  DatabaseBackup,
  KeyRound,
  ListChecks,
  LogOut,
  Percent,
  Ruler,
  Tags,
} from 'lucide-react'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'

import { toast } from 'sonner'
import { z } from 'zod'
import { useSignOut } from '@/app/use-sign-out'
import { ListRow, RowList } from '@/components/shared/blocks'
import { PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { NewPasswordForm } from '../auth/auth-pages'
import { parsePercent, percentToInput } from '@/lib/calc/markup'
import {
  useCompanySettings,
  useDefaultMarkup,
  useSaveCompanySettings,
  useSaveDefaultMarkup,
} from './api'

const LINKS = [
  { to: '/settings/company', label: 'Компанія', hint: 'Назва й телефон', icon: Building },
  {
    to: '/settings/markup',
    label: 'Націнка на матеріали',
    hint: 'Типова для кожного нового матеріалу',
    icon: Percent,
  },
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
  {
    to: '/settings/backup',
    label: 'Резервна копія',
    hint: 'Файл з усіма даними й фото',
    icon: DatabaseBackup,
  },
  { to: '/settings/password', label: 'Пароль', hint: 'Змінити пароль входу', icon: KeyRound },
]

export function SettingsPage() {
  const signOut = useSignOut()
  return (
    <div>
      <PageHeader title="Налаштування" />
      <RowList className="md:max-w-xl">
        {LINKS.map(({ to, label, hint, icon }) => (
          <ListRow key={to} to={to} icon={icon} title={label} subtitle={hint} chevron />
        ))}
      </RowList>
      <Button variant="outline" size="lg" className="mt-4 w-full md:w-auto" onClick={signOut}>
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
        <form
          onSubmit={onSubmit}
          noValidate
          className="rounded-xl border bg-card p-4 md:max-w-xl md:p-5"
        >
          <FieldGroup>
            <Field data-invalid={Boolean(errors.company_name)}>
              <FieldLabel htmlFor="company_name">Назва компанії</FieldLabel>
              <Input
                id="company_name"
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
              size="lg"
              className="w-full md:w-auto"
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

const markupSchema = z.object({
  percent: z
    .string()
    .trim()
    .refine(
      (v) => parsePercent(v) !== null,
      'Від 0 до 1000, до двох знаків після коми: 30 або 12,5',
    ),
})

/** Типова націнка: підставляється в кожен новий запис матеріалу; на вже додані не впливає. */
export function MarkupSettingsPage() {
  const query = useDefaultMarkup()
  const save = useSaveDefaultMarkup()
  const form = useForm<z.infer<typeof markupSchema>>({
    resolver: zodResolver(markupSchema),
    defaultValues: { percent: '' },
  })

  const { reset } = form
  useEffect(() => {
    if (query.data !== undefined) reset({ percent: percentToInput(query.data) })
  }, [query.data, reset])

  const onSubmit = form.handleSubmit((values) =>
    save.mutateAsync(parsePercent(values.percent) ?? 0).then(
      () => toast.success('Збережено'),
      (error: unknown) => form.setError('root', { message: errorMessage(error) }),
    ),
  )

  const { errors, isSubmitting, isDirty } = form.formState
  return (
    <div>
      <PageHeader title="Націнка на матеріали" back={{ to: '/settings', label: 'Налаштування' }} />
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(query.error)}
        </p>
      ) : (
        <form
          onSubmit={onSubmit}
          noValidate
          className="rounded-xl border bg-card p-4 md:max-w-xl md:p-5"
        >
          <FieldGroup>
            <Field data-invalid={Boolean(errors.percent)}>
              <FieldLabel htmlFor="default_markup">Типова націнка, %</FieldLabel>
              <Input
                id="default_markup"
                inputMode="decimal"
                disabled={query.isPending}
                {...form.register('percent')}
              />
              <FieldError errors={[errors.percent]} />
              <FieldDescription>
                Підставляється в кожне нове додавання матеріалу на об'єкт; у самому записі її можна
                змінити. Зміна тут не впливає на вже додані матеріали.
              </FieldDescription>
            </Field>
            <FieldError errors={[errors.root]} />
            <Button
              type="submit"
              size="lg"
              className="w-full md:w-auto"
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
      <div className="rounded-xl border bg-card p-4 md:max-w-xl md:p-5">
        <NewPasswordForm
          submitLabel="Змінити пароль"
          onDone={() => toast.success('Пароль змінено')}
        />
      </div>
    </div>
  )
}
