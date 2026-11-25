import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronDown, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, TextArea } from '@/components/shared/fields'
import { FormSheet } from '@/components/shared/form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { findDuplicates } from '@/lib/calc/dedup'
import { errorMessage } from '@/lib/errors'
import { type Client, useClients, useSaveClient } from './api'

const phone = z
  .string()
  .trim()
  .max(50, 'Не більше 50 символів')
  .regex(/^[\d\s()+-]*$/, 'Лише цифри, пробіли, +, -, ( )')

const clientSchema = z.object({
  name: z.string().trim().min(1, "Вкажіть ім'я").max(200, 'Не більше 200 символів'),
  phone,
  phone_extra: phone,
  address: z.string().trim().max(300, 'Не більше 300 символів'),
  notes: z.string().trim().max(4000, 'Не більше 4000 символів'),
})
type Values = z.infer<typeof clientSchema>

const empty: Values = { name: '', phone: '', phone_extra: '', address: '', notes: '' }

/** Створення / зміна клієнта. Обов'язкове лише ім'я; решта — під «+ Ще дані». */
export function ClientFormSheet({
  open,
  onOpenChange,
  client,
  initialName = '',
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  client?: Client | null
  initialName?: string
  onSaved?: (id: string) => void
}) {
  const save = useSaveClient()
  const clients = useClients()
  const [more, setMore] = useState(false)
  const form = useForm<Values>({ resolver: zodResolver(clientSchema), defaultValues: empty })
  const { reset, control } = form

  // Під час відкриття: показати «ще дані», якщо вони вже заповнені (стан змінюється в рендері, не в ефекті)
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const openKey = open ? (client?.id ?? 'new') : null
  if (openKey !== openedFor) {
    setOpenedFor(openKey)
    if (openKey) {
      setMore(
        Boolean(client && (client.phone || client.phone_extra || client.address || client.notes)),
      )
    }
  }

  useEffect(() => {
    if (!open) return
    const values = client
      ? {
          name: client.name,
          phone: client.phone,
          phone_extra: client.phone_extra,
          address: client.address,
          notes: client.notes,
        }
      : { ...empty, name: initialName }
    reset(values)
  }, [open, client, initialName, reset])

  const [name, phoneValue] = useWatch({ control, name: ['name', 'phone'] })
  const duplicates = useMemo(
    () =>
      findDuplicates({ name: name ?? '', phone: phoneValue ?? '' }, clients.data ?? [], client?.id),
    [name, phoneValue, clients.data, client?.id],
  )

  const submit = (addAnother: boolean) =>
    form.handleSubmit((values) =>
      save.mutateAsync({ id: client?.id, values }).then(
        (id) => {
          toast.success(client ? 'Клієнта збережено' : 'Клієнта додано')
          onSaved?.(id)
          if (addAnother) {
            reset(empty)
            setMore(false)
          } else onOpenChange(false)
        },
        (error: unknown) => form.setError('root', { message: errorMessage(error) }),
      ),
    )()

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={client ? 'Змінити клієнта' : 'Новий клієнт'}
      footer={
        client ? (
          <>
            <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
              Скасувати
            </Button>
            <Button size="lg" disabled={isSubmitting} onClick={() => void submit(false)}>
              Зберегти
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              size="lg"
              disabled={isSubmitting}
              onClick={() => void submit(true)}
            >
              Зберегти й додати ще
            </Button>
            <Button size="lg" disabled={isSubmitting} onClick={() => void submit(false)}>
              Зберегти
            </Button>
          </>
        )
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        <FormField label="Ім'я" htmlFor="client-name" error={errors.name?.message}>
          <Input
            id="client-name"
            autoComplete="name"
            {...form.register('name')}
            aria-invalid={Boolean(errors.name)}
          />
        </FormField>

        {more ? (
          <>
            <FormField label="Телефон" htmlFor="client-phone" error={errors.phone?.message}>
              <Input
                id="client-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                {...form.register('phone')}
              />
            </FormField>
            <FormField
              label="Додатковий телефон"
              htmlFor="client-phone2"
              error={errors.phone_extra?.message}
            >
              <Input
                id="client-phone2"
                type="tel"
                inputMode="tel"
                {...form.register('phone_extra')}
              />
            </FormField>
            <FormField label="Адреса" htmlFor="client-address" error={errors.address?.message}>
              <Input
                id="client-address"
                autoComplete="street-address"
                {...form.register('address')}
              />
            </FormField>
            <FormField label="Нотатки" htmlFor="client-notes" error={errors.notes?.message}>
              <TextArea id="client-notes" {...form.register('notes')} />
            </FormField>
          </>
        ) : (
          <Button type="button" variant="ghost" className="w-fit" onClick={() => setMore(true)}>
            <ChevronDown /> Ще дані: телефон, адреса, нотатки
          </Button>
        )}

        {duplicates.length > 0 && (
          <div className="grid gap-2 rounded-xl bg-ochre-soft p-3.5 text-[13px] text-ochre-ink">
            <span className="flex items-center gap-2 font-semibold">
              <Users className="size-4" /> Можливо, цей клієнт уже є
            </span>
            {duplicates.map(({ client: c, reason }) => (
              <Link
                key={c.id}
                to={`/clients/${c.id}`}
                onClick={() => onOpenChange(false)}
                className="flex items-center justify-between gap-2 rounded-lg bg-card/70 px-3 py-2 text-foreground underline-offset-2 hover:underline"
              >
                <span className="truncate font-medium">{c.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {reason === 'phone' ? 'той самий телефон' : 'схоже ім’я'}
                </span>
              </Link>
            ))}
            <span>Якщо це інша людина — просто збережіть.</span>
          </div>
        )}

        {errors.root?.message && (
          <p role="alert" className="text-sm text-destructive">
            {errors.root.message}
          </p>
        )}
      </form>
    </FormSheet>
  )
}
