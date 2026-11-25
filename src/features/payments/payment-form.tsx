import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useMemo } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { AmountInput, FormSheet, ImpactNote } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { parseMoney, todayKyiv } from '@/lib/format'
import { kopecksToInput, toHryvnias, toKopecks } from '@/lib/money'
import { objectState, useObjectSummaries } from '../objects/api'
import { type Payment, useSavePayment } from './api'

const schema = z.object({
  object_id: z.string().min(1, "Виберіть об'єкт"),
  amount: z
    .string()
    .trim()
    .refine((v) => {
      const k = parseMoney(v)
      return k !== null && k > 0
    }, 'Вкажіть суму більшу за 0, напр. 30000 або 30 000,50'),
  date: z.string().min(1, 'Вкажіть дату'),
  comment: z.string().trim().max(500, 'Не більше 500 символів'),
})
type Values = z.infer<typeof schema>

/** Оплата від клієнта: об'єкт → сума. Зміна — та сама форма; історію пише база. */
export function PaymentFormSheet({
  open,
  onOpenChange,
  objectId,
  payment,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  objectId?: string
  payment?: Payment | null
}) {
  const save = useSavePayment()
  const objects = useObjectSummaries()
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { object_id: '', amount: '', date: todayKyiv(), comment: '' },
  })
  const { reset, control } = form

  useEffect(() => {
    if (!open) return
    reset(
      payment
        ? {
            object_id: payment.object_id,
            amount: kopecksToInput(toKopecks(payment.amount)),
            date: payment.date,
            comment: payment.comment,
          }
        : { object_id: objectId ?? '', amount: '', date: todayKyiv(), comment: '' },
    )
  }, [open, payment, objectId, reset])

  // Об'єкти для вибору: не в архіві; активні першими, потім завершені (оплата дозволена й там)
  const choices = useMemo(
    () =>
      (objects.data ?? [])
        .filter((o) => objectState(o) !== 'archived' || o.id === payment?.object_id)
        .sort((a, b) => Number(Boolean(a.completed_at)) - Number(Boolean(b.completed_at))),
    [objects.data, payment?.object_id],
  )

  const [objectValue, amountValue] = useWatch({ control, name: ['object_id', 'amount'] })
  const summary = choices.find((o) => o.id === objectValue)
  const amountK = parseMoney(amountValue ?? '') ?? 0
  const before = summary?.left_to_pay === null || !summary ? null : toKopecks(summary.left_to_pay)
  const editingSame = payment && payment.object_id === objectValue ? toKopecks(payment.amount) : 0
  const after = before === null ? null : before + editingSame - amountK

  const submit = (addAnother: boolean) =>
    form.handleSubmit((v) =>
      save
        .mutateAsync({
          id: payment?.id,
          values: {
            object_id: v.object_id,
            amount: toHryvnias(parseMoney(v.amount) ?? 0),
            date: v.date,
            comment: v.comment,
          },
        })
        .then(
          () => {
            toast.success(payment ? 'Оплату змінено' : 'Оплату записано')
            if (addAnother) reset({ object_id: v.object_id, amount: '', date: v.date, comment: '' })
            else onOpenChange(false)
          },
          (error: unknown) => form.setError('root', { message: errorMessage(error) }),
        ),
    )()

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={payment ? 'Змінити оплату' : 'Оплата від клієнта'}
      footer={
        payment ? (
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
              Зберегти оплату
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
        {!objectId && (
          <FormField label="Об'єкт" htmlFor="payment-object" error={errors.object_id?.message}>
            <NativeSelect
              id="payment-object"
              {...form.register('object_id')}
              aria-invalid={Boolean(errors.object_id)}
            >
              <option value="" disabled>
                Виберіть об'єкт
              </option>
              {choices.map((o) => (
                <option key={o.id} value={o.id ?? ''}>
                  {o.address} · {o.client_name}
                  {o.completed_at ? ' (завершено)' : ''}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        )}

        <div className="grid gap-1.5">
          <AmountInput
            id="payment-amount"
            label="Сума"
            invalid={Boolean(errors.amount)}
            {...form.register('amount')}
          />
          {errors.amount?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.amount.message}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Дата" htmlFor="payment-date" error={errors.date?.message}>
            <Input
              id="payment-date"
              type="date"
              min="2020-01-01"
              max={todayKyiv()}
              {...form.register('date')}
            />
          </FormField>
          <FormField label="Коментар" htmlFor="payment-comment" error={errors.comment?.message}>
            <Input id="payment-comment" placeholder="необов'язково" {...form.register('comment')} />
          </FormField>
        </div>

        {summary && after !== null && (
          <ImpactNote
            title={after < 0 ? 'Переплата після збереження' : 'Залишиться отримати'}
            before={<Money value={before ?? 0} size="sm" className="font-normal" />}
            after={
              <Money
                value={Math.abs(after)}
                size="sm"
                className={after < 0 ? 'text-ochre-ink' : ''}
              />
            }
          />
        )}
        {summary && after === null && (
          <p className="text-[13px] text-muted-foreground">
            Вартість робіт ще не вказана — «залишилось отримати» порахується, коли її додати.
          </p>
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
