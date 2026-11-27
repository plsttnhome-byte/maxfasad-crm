import { zodResolver } from '@hookform/resolvers/zod'
import { Info, Lock, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { FormSheet, ImpactNote } from '@/components/shared/form'
import { LayerBar } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { estimateCostKopecks, shortageQty } from '@/lib/calc/stock'
import { errorMessage } from '@/lib/errors'
import { decimalToInput, formatDate, formatQty, parseDecimal, todayKyiv } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { objectState, useObjectSummaries } from '../objects/api'
import { type StockRow, useItems, useObjectUsages, useSaveUsage } from './api'
import { ItemPicker } from './item-picker'
import { PurchaseFormSheet } from './purchase-form'

const schema = z.object({
  object_id: z.string().min(1, "Виберіть об'єкт"),
  item_id: z.string().min(1, 'Виберіть товар'),
  qty: z
    .string()
    .trim()
    .refine(
      (v) => Number(parseDecimal(v, 3) ?? 0) > 0,
      'Кількість більша за 0, до 3 знаків після коми',
    ),
  date: z.string().min(1, 'Вкажіть дату'),
  comment: z.string().trim().max(500, 'Не більше 500 символів'),
})
type Values = z.infer<typeof schema>

/**
 * «Використано на об'єкті»: об'єкт → товар → фактична кількість.
 * Один товар — один запис на об'єкті: якщо товар уже записано, форма змінює кількість у ньому.
 * Не вистачає на складі → «Є 12, вказано 15» → «Записати 12» / «Додати закупівлю» / «Скасувати».
 */
export function UsageFormSheet({
  open,
  onOpenChange,
  objectId,
  itemId,
  usage,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  objectId?: string
  itemId?: string
  usage?: StockRow | null
}) {
  const save = useSaveUsage()
  const items = useItems()
  const objects = useObjectSummaries()
  const [buying, setBuying] = useState(false)
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      object_id: objectId ?? '',
      item_id: itemId ?? '',
      qty: '',
      date: todayKyiv(),
      comment: '',
    },
  })
  const { reset, control, setValue } = form

  useEffect(() => {
    if (!open) return
    reset(
      usage
        ? {
            object_id: usage.object_id ?? '',
            item_id: usage.item_id ?? '',
            qty: decimalToInput(usage.qty),
            date: usage.date ?? todayKyiv(),
            comment: usage.comment ?? '',
          }
        : {
            object_id: objectId ?? '',
            item_id: itemId ?? '',
            qty: '',
            date: todayKyiv(),
            comment: '',
          },
    )
  }, [open, usage, objectId, itemId, reset])

  const [objectValue, itemValue, qtyValue] = useWatch({
    control,
    name: ['object_id', 'item_id', 'qty'],
  })
  const objectUsages = useObjectUsages(objectValue || undefined)
  const item = (items.data ?? []).find((i) => i.id === itemValue)
  const unit = item?.unit?.name ?? ''

  // Наявний запис цього товару на цьому об'єкті (якщо форма відкрита як «новий»)
  const existing = useMemo(
    () =>
      usage
        ? undefined
        : (objectUsages.data ?? []).find((u) => u.item_id === itemValue && !u.cancelled_at),
    [usage, objectUsages.data, itemValue],
  )
  const [filledFrom, setFilledFrom] = useState<string | null>(null)
  if (open && existing && filledFrom !== existing.id) {
    setFilledFrom(existing.id)
    setValue('qty', decimalToInput(existing.qty))
    setValue('date', existing.date)
  }
  const target = usage
    ? {
        id: usage.id ?? '',
        item_id: usage.item_id,
        qty: usage.qty,
        cost: usage.amount,
        object_id: usage.object_id,
      }
    : existing
      ? {
          id: existing.id,
          item_id: existing.item_id,
          qty: existing.qty,
          cost: existing.total_cost,
          object_id: existing.object_id,
        }
      : null

  // Скільки доступно: залишок + кількість цього ж запису (вона повернеться під час зміни)
  const available =
    Number(item?.stock_qty ?? 0) +
    (target && target.item_id === itemValue ? Number(target.qty ?? 0) : 0)
  const qty = parseDecimal(qtyValue ?? '', 3)
  const shortage = item && qty ? shortageQty(qty, available) : 0

  const choices = useMemo(
    () =>
      (objects.data ?? []).filter((o) => objectState(o) === 'active' || o.id === usage?.object_id),
    [objects.data, usage?.object_id],
  )
  const summary = choices.find((o) => o.id === objectValue)

  // «Що зміниться» в прибутку об'єкта — приблизно, за середньою собівартістю
  const estimate = qty && item ? estimateCostKopecks(qty, item.avg_cost) : 0
  const replaced = target && target.object_id === objectValue ? toKopecks(target.cost) : 0
  const priceK = summary?.price === null || !summary ? null : toKopecks(summary.price)
  const materialsBefore = toKopecks(summary?.materials_total ?? 0)
  const expensesK = toKopecks(summary?.expenses_total ?? 0)
  const materialsAfter = materialsBefore - replaced + estimate
  const profitBefore = priceK === null ? null : priceK - materialsBefore - expensesK
  const profitAfter = priceK === null ? null : priceK - materialsAfter - expensesK

  // Матеріал завершеного об'єкта: змінюється лише кількість; різниця собівартості — виправлення
  const completedObject = usage
    ? (objects.data ?? []).find((o) => o.id === usage.object_id && o.completed_at)
    : undefined
  const locked = Boolean(completedObject && usage && !usage.cancelled_at)
  const correction = locked && usage ? toKopecks(usage.amount) - estimate : 0

  const submit = (addAnother: boolean) =>
    form.handleSubmit((v) => {
      if (shortage > 0) return
      if (locked && usage) {
        return save
          .mutateAsync({
            id: usage.id ?? undefined,
            values: {
              object_id: usage.object_id ?? '',
              item_id: usage.item_id ?? '',
              qty: parseDecimal(v.qty, 3) ?? '0',
              date: usage.date ?? v.date,
              comment: usage.comment ?? '',
            },
          })
          .then(
            () => {
              toast.success('Кількість змінено — різницю враховано у виправленнях')
              onOpenChange(false)
            },
            (error: unknown) => form.setError('root', { message: errorMessage(error) }),
          )
      }
      return save
        .mutateAsync({
          id: target?.id || undefined,
          values: {
            object_id: v.object_id,
            item_id: v.item_id,
            qty: parseDecimal(v.qty, 3) ?? '0',
            date: v.date,
            comment: v.comment,
          },
        })
        .then(
          () => {
            toast.success(target ? 'Кількість змінено' : "Записано на об'єкт")
            if (addAnother) {
              reset({ ...v, item_id: '', qty: '', comment: '' })
              setFilledFrom(null)
            } else onOpenChange(false)
          },
          (error: unknown) => form.setError('root', { message: errorMessage(error) }),
        )
    })()

  const { errors, isSubmitting } = form.formState
  return (
    <>
      <FormSheet
        open={open && !buying}
        onOpenChange={onOpenChange}
        title={
          locked
            ? "Змінити кількість (об'єкт завершено)"
            : usage || existing
              ? 'Змінити кількість'
              : "Використано на об'єкті"
        }
        footer={
          usage ? (
            <>
              <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
                Скасувати
              </Button>
              <Button
                size="lg"
                disabled={isSubmitting || shortage > 0}
                onClick={() => void submit(false)}
              >
                Зберегти
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="lg"
                disabled={isSubmitting || shortage > 0}
                onClick={() => void submit(true)}
              >
                Зберегти й додати ще
              </Button>
              <Button
                size="lg"
                disabled={isSubmitting || shortage > 0}
                onClick={() => void submit(false)}
              >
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
          {locked && usage && (
            <>
              <p className="flex gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
                <Lock className="size-4 shrink-0" />
                <span>
                  Об'єкт завершено: можна змінити лише кількість (зокрема дописати забуте). Різниця
                  собівартості піде у «Виправлення завершених об'єктів» поточного місяця; фінальний
                  прибуток не зміниться.
                </span>
              </p>
              <dl className="grid gap-1 rounded-xl border p-3.5 text-sm">
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted-foreground">Об'єкт</dt>
                  <dd className="break-words">{completedObject?.address}</dd>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted-foreground">Товар</dt>
                  <dd className="break-words">{usage.item_name}</dd>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted-foreground">Дата</dt>
                  <dd>{formatDate(usage.date ?? '')}</dd>
                </div>
                {usage.comment && (
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-muted-foreground">Коментар</dt>
                    <dd className="break-words">{usage.comment}</dd>
                  </div>
                )}
              </dl>
            </>
          )}
          {!locked && (
            <>
              <FormField label="Об'єкт" htmlFor="usage-object" error={errors.object_id?.message}>
                <NativeSelect
                  id="usage-object"
                  {...form.register('object_id')}
                  aria-invalid={Boolean(errors.object_id)}
                >
                  <option value="" disabled>
                    Виберіть об'єкт
                  </option>
                  {choices.map((o) => (
                    <option key={o.id} value={o.id ?? ''}>
                      {o.address} · {o.client_name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>

              <ItemPicker
                id="usage-item"
                value={itemValue}
                onChange={(id) => setValue('item_id', id, { shouldValidate: true })}
                error={errors.item_id?.message}
                keepId={usage?.item_id ?? undefined}
              />
            </>
          )}

          {existing && (
            <p className="flex gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
              <Info className="size-4 shrink-0" />
              Цей товар уже записано на об'єкт: {formatQty(existing.qty)} {unit}. Вкажіть фактичну
              кількість — запис зміниться, нового не буде.
            </p>
          )}

          <FormField
            label={unit ? `Фактично використано, ${unit}` : 'Фактично використано'}
            htmlFor="usage-qty"
            error={errors.qty?.message}
            hint={item ? `На складі: ${formatQty(item.stock_qty)} ${unit}` : undefined}
          >
            <Input
              id="usage-qty"
              inputMode="decimal"
              autoComplete="off"
              {...form.register('qty')}
              aria-invalid={Boolean(errors.qty) || shortage > 0}
            />
          </FormField>

          {shortage > 0 && (
            <div className="grid gap-2.5 rounded-xl bg-ochre-soft p-3.5 text-[13px] text-ochre-ink">
              <span className="flex items-center gap-2 font-semibold">
                <TriangleAlert className="size-4" /> Є {formatQty(available)}, вказано{' '}
                {formatQty(qty)} {unit}
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={available <= 0}
                  onClick={() =>
                    setValue('qty', decimalToInput(available), { shouldValidate: true })
                  }
                >
                  Записати {formatQty(available)}
                </Button>
                <Button type="button" variant="outline" onClick={() => setBuying(true)}>
                  Додати закупівлю
                </Button>
                <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                  Скасувати
                </Button>
              </div>
            </div>
          )}

          {locked && item && qty && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/70 p-3.5 text-[13px]">
              <span>Виправлення поточного місяця (приблизно)</span>
              <Money value={correction} size="sm" sign="always" tone="auto" />
            </div>
          )}

          {!locked && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <FormField label="Дата" htmlFor="usage-date" error={errors.date?.message}>
                  <Input
                    id="usage-date"
                    type="date"
                    min="2020-01-01"
                    max={todayKyiv()}
                    {...form.register('date')}
                  />
                </FormField>
                <FormField label="Коментар" htmlFor="usage-comment" error={errors.comment?.message}>
                  <Input
                    id="usage-comment"
                    placeholder="необов'язково"
                    {...form.register('comment')}
                  />
                </FormField>
              </div>

              {summary && profitBefore !== null && profitAfter !== null && item && qty && (
                <ImpactNote
                  title="Прибуток об'єкта після збереження (приблизно)"
                  before={
                    <Money value={profitBefore} size="sm" tone="auto" className="font-normal" />
                  }
                  after={<Money value={profitAfter} size="sm" tone="auto" />}
                >
                  <LayerBar
                    price={priceK}
                    materials={materialsAfter}
                    expenses={expensesK}
                    size="sm"
                  />
                </ImpactNote>
              )}
            </>
          )}

          {errors.root?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root.message}
            </p>
          )}
        </form>
      </FormSheet>
      <PurchaseFormSheet open={buying} onOpenChange={setBuying} itemId={itemValue || undefined} />
    </>
  )
}
