import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect, TextArea } from '@/components/shared/fields'
import { FormSheet } from '@/components/shared/form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { parseMoney } from '@/lib/format'
import { kopecksToInput, toHryvnias, toKopecks } from '@/lib/money'
import { useClients, useSaveClient } from '../clients/api'
import { useDictionary } from '../settings/api'
import { type ObjectRow, useSaveObject } from './api'

const NEW_CLIENT = '__new__'

const schema = z
  .object({
    // порожньо — без клієнта (клієнта можна додати пізніше)
    client_id: z.string(),
    new_client_name: z.string().trim().max(200, 'Не більше 200 символів'),
    new_client_phone: z
      .string()
      .trim()
      .max(50)
      .regex(/^[\d\s()+-]*$/, 'Лише цифри, пробіли, +, -, ( )'),
    address: z.string().trim().min(1, 'Вкажіть адресу').max(300, 'Не більше 300 символів'),
    name: z.string().trim().max(200, 'Не більше 200 символів'),
    price: z
      .string()
      .trim()
      .refine((v) => v === '' || parseMoney(v) !== null, 'Сума у форматі 120000 або 120 000,50'),
    facade_area_m2: z
      .string()
      .trim()
      .refine((v) => v === '' || /^\d+([.,]\d{1,2})?$/.test(v), 'Площа у форматі 210 або 210,5'),
    start_date: z
      .string()
      .refine((v) => v === '' || (v >= '2020-01-01' && v <= '2100-01-01'), 'Некоректна дата'),
    status_id: z.string(),
    work_notes: z.string().trim().max(4000, 'Не більше 4000 символів'),
  })
  .refine((v) => v.client_id !== NEW_CLIENT || v.new_client_name.length > 0, {
    path: ['new_client_name'],
    message: "Вкажіть ім'я нового клієнта",
  })
type Values = z.infer<typeof schema>

const empty: Values = {
  client_id: '',
  new_client_name: '',
  new_client_phone: '',
  address: '',
  name: '',
  price: '',
  facade_area_m2: '',
  start_date: '',
  status_id: '',
  work_notes: '',
}

/** Створення / зміна об'єкта. Обов'язкова лише адреса (клієнт — за бажанням); назва береться з адреси. */
export function ObjectFormSheet({
  open,
  onOpenChange,
  object,
  clientId,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  object?: ObjectRow | null
  clientId?: string
  onSaved?: (id: string) => void
}) {
  const clients = useClients()
  const statuses = useDictionary('object_statuses')
  const saveObject = useSaveObject()
  const saveClient = useSaveClient()
  const [more, setMore] = useState(false)
  const [nameTouched, setNameTouched] = useState(false)
  const completed = Boolean(object?.completed_at)

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: empty })
  const { reset, setValue, control } = form

  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const openKey = open ? (object?.id ?? 'new') : null
  if (openKey !== openedFor) {
    setOpenedFor(openKey)
    if (openKey) {
      setNameTouched(Boolean(object && object.name !== object.address))
      setMore(Boolean(object))
    }
  }

  useEffect(() => {
    if (!open) return
    if (object) {
      reset({
        ...empty,
        client_id: object.client_id ?? '',
        address: object.address,
        name: object.name,
        price: object.price === null ? '' : kopecksToInput(toKopecks(object.price)),
        facade_area_m2:
          object.facade_area_m2 === null ? '' : String(object.facade_area_m2).replace('.', ','),
        start_date: object.start_date ?? '',
        status_id: object.status_id ?? '',
        work_notes: object.work_notes,
      })
    } else {
      reset({ ...empty, client_id: clientId ?? '' })
    }
  }, [open, object, clientId, reset])

  const [clientValue, address] = useWatch({ control, name: ['client_id', 'address'] })
  useEffect(() => {
    if (!nameTouched) setValue('name', address ?? '')
  }, [address, nameTouched, setValue])

  const activeClients = useMemo(
    () => (clients.data ?? []).filter((c) => !c.archived_at || c.id === object?.client_id),
    [clients.data, object?.client_id],
  )
  const statusOptions = useMemo(
    () =>
      (statuses.data ?? []).filter(
        (s) => (!s.is_hidden && !s.is_completed) || s.id === object?.status_id,
      ),
    [statuses.data, object?.status_id],
  )
  // Статус вибирають лише коли є з чого: новий об'єкт отримує «В роботі» (перший звичайний),
  // «Завершено» ставить лише завершення. Додаткові статуси можна додати в Налаштуваннях.
  const ordinaryCount = (statuses.data ?? []).filter((s) => !s.is_hidden && !s.is_completed).length
  const showStatus = !completed && ordinaryCount > 1

  const submit = form.handleSubmit(async (v) => {
    try {
      let client = v.client_id
      if (client === NEW_CLIENT) {
        client = await saveClient.mutateAsync({
          values: {
            name: v.new_client_name,
            phone: v.new_client_phone,
            phone_extra: '',
            address: '',
            notes: '',
          },
        })
      }
      const price = v.price === '' ? null : parseMoney(v.price)
      const id = await saveObject.mutateAsync({
        id: object?.id,
        values: {
          client_id: client || null,
          address: v.address,
          name: v.name || v.address,
          work_notes: v.work_notes,
          facade_area_m2:
            v.facade_area_m2 === '' ? null : Number(v.facade_area_m2.replace(',', '.')),
          price: price === null ? null : toHryvnias(price),
          start_date: v.start_date || null,
          status_id: v.status_id || null,
        },
      })
      toast.success(object ? "Об'єкт збережено" : "Об'єкт додано")
      onOpenChange(false)
      onSaved?.(id)
    } catch (error) {
      form.setError('root', { message: errorMessage(error) })
    }
  })

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      error={errors.root?.message}
      open={open}
      onOpenChange={onOpenChange}
      title={object ? "Змінити об'єкт" : "Новий об'єкт"}
      footer={
        <>
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button size="lg" disabled={isSubmitting} onClick={() => void submit()}>
            Зберегти
          </Button>
        </>
      }
    >
      {/* Колонка minmax(0,1fr): без неї сітка розтягується до найширшого варіанта списку
          клієнтів (ім'я + телефон) і поля виходять за правий край шторки. */}
      <form
        noValidate
        className="grid grid-cols-[minmax(0,1fr)] gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <FormField
          label="Клієнт (необов'язково)"
          htmlFor="object-client"
          error={errors.client_id?.message}
        >
          <NativeSelect
            id="object-client"
            {...form.register('client_id')}
            aria-invalid={Boolean(errors.client_id)}
          >
            <option value="">Без клієнта</option>
            {activeClients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.phone ? ` · ${c.phone}` : ''}
              </option>
            ))}
            <option value={NEW_CLIENT}>+ Новий клієнт…</option>
          </NativeSelect>
        </FormField>

        {clientValue === NEW_CLIENT && (
          <div className="grid gap-3 rounded-xl bg-muted/60 p-3.5">
            <FormField
              label="Ім'я нового клієнта"
              htmlFor="object-new-client"
              error={errors.new_client_name?.message}
            >
              <Input id="object-new-client" {...form.register('new_client_name')} />
            </FormField>
            <FormField
              label="Телефон (необов'язково)"
              htmlFor="object-new-phone"
              error={errors.new_client_phone?.message}
            >
              <Input
                id="object-new-phone"
                type="tel"
                inputMode="tel"
                {...form.register('new_client_phone')}
              />
            </FormField>
          </div>
        )}

        <FormField label="Адреса" htmlFor="object-address" error={errors.address?.message}>
          <Input
            id="object-address"
            placeholder="вул. Шевченка 12"
            {...form.register('address')}
            aria-invalid={Boolean(errors.address)}
          />
        </FormField>

        <FormField
          label="Загальна сума для клієнта, грн"
          htmlFor="object-price"
          error={errors.price?.message}
          hint={
            completed
              ? "Об'єкт завершено — суму змінюють через «Виправити загальну суму»"
              : 'Повна погоджена сума за об’єкт: робота й матеріали разом. Можна вказати пізніше.'
          }
        >
          <Input
            id="object-price"
            inputMode="decimal"
            disabled={completed}
            {...form.register('price')}
          />
        </FormField>

        {more ? (
          <>
            <FormField
              label="Назва"
              htmlFor="object-name"
              error={errors.name?.message}
              hint="За замовчуванням — адреса"
            >
              <Input
                id="object-name"
                {...form.register('name', { onChange: () => setNameTouched(true) })}
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField
                label="Площа, м²"
                htmlFor="object-area"
                error={errors.facade_area_m2?.message}
              >
                <Input id="object-area" inputMode="decimal" {...form.register('facade_area_m2')} />
              </FormField>
              <FormField
                label="Початок робіт"
                htmlFor="object-start"
                error={errors.start_date?.message}
              >
                <Input
                  id="object-start"
                  type="date"
                  max="2100-01-01"
                  {...form.register('start_date')}
                />
              </FormField>
            </div>
            {showStatus && (
              <FormField label="Статус" htmlFor="object-status">
                <NativeSelect id="object-status" {...form.register('status_id')}>
                  {!object && <option value="">Перший у списку</option>}
                  {statusOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            )}
            <FormField label="Про роботи" htmlFor="object-notes" error={errors.work_notes?.message}>
              <TextArea
                id="object-notes"
                placeholder="Система утеплення, товщина, домовленості"
                {...form.register('work_notes')}
              />
            </FormField>
          </>
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="h-auto min-h-10 w-fit max-w-full justify-start py-2 text-left whitespace-normal"
            onClick={() => setMore(true)}
          >
            <ChevronDown /> Ще: назва, площа, дата{showStatus ? ', статус' : ''}, про роботи
          </Button>
        )}
      </form>
    </FormSheet>
  )
}
