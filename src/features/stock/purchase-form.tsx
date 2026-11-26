import { zodResolver } from '@hookform/resolvers/zod'
import { TriangleAlert } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField } from '@/components/shared/fields'
import { AmountInput, FormSheet } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { lineTotalKopecks, priceDiffersMuch } from '@/lib/calc/stock'
import { errorMessage } from '@/lib/errors'
import { decimalToInput, formatPrice, parseDecimal, todayKyiv } from '@/lib/format'
import { type StockRow, useItems, useSavePurchase } from './api'
import { ItemPicker } from './item-picker'

const schema = z.object({
  item_id: z.string().min(1, 'Виберіть товар'),
  qty: z
    .string()
    .trim()
    .refine(
      (v) => Number(parseDecimal(v, 3) ?? 0) > 0,
      'Кількість більша за 0, до 3 знаків після коми',
    ),
  unit_cost: z
    .string()
    .trim()
    .refine((v) => Number(parseDecimal(v, 4) ?? 0) > 0, 'Ціна більша за 0, напр. 550 або 12,75'),
  date: z.string().min(1, 'Вкажіть дату'),
  comment: z.string().trim().max(500, 'Не більше 500 символів'),
})
type Values = z.infer<typeof schema>

/**
 * Закупівля: товар → кількість → ціна за одиницю. Змінюється завжди; якщо товар уже
 * використовували після неї — попередження, що зміна перерахує собівартість цих записів.
 */
export function PurchaseFormSheet({
  open,
  onOpenChange,
  itemId,
  purchase,
  onRecordUsage,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  itemId?: string
  purchase?: StockRow | null
  /** Після нової закупівлі — запропонувати «Записати на об'єкт». */
  onRecordUsage?: (itemId: string) => void
}) {
  const save = useSavePurchase()
  const items = useItems()
  const empty = (): Values => ({
    item_id: itemId ?? '',
    qty: '',
    unit_cost: '',
    date: todayKyiv(),
    comment: '',
  })
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: empty() })
  const { reset, control, setValue, getValues } = form

  useEffect(() => {
    if (!open) return
    reset(
      purchase
        ? {
            item_id: purchase.item_id ?? '',
            qty: decimalToInput(purchase.qty),
            unit_cost: decimalToInput(purchase.unit_cost),
            date: purchase.date ?? todayKyiv(),
            comment: purchase.comment ?? '',
          }
        : {
            item_id: itemId ?? '',
            qty: '',
            unit_cost: '',
            date: todayKyiv(),
            comment: '',
          },
    )
  }, [open, purchase, itemId, reset])

  const [itemValue, qtyValue, costValue] = useWatch({
    control,
    name: ['item_id', 'qty', 'unit_cost'],
  })
  const item = useMemo(
    () => (items.data ?? []).find((i) => i.id === itemValue),
    [items.data, itemValue],
  )

  // Ціна з минулої закупівлі — коли вибрали товар, а ціну ще не вводили.
  // Окремий ефект після reset() вище: інакше скидання під час відкриття стирає підставлену ціну.
  const lastPrice = item?.last_purchase_price ?? null
  useEffect(() => {
    if (!open || purchase || lastPrice === null) return
    if (!getValues('unit_cost')) setValue('unit_cost', decimalToInput(lastPrice))
  }, [open, purchase, itemValue, lastPrice, getValues, setValue])

  const qty = parseDecimal(qtyValue ?? '', 3)
  const cost = parseDecimal(costValue ?? '', 4)
  const total = qty && cost ? lineTotalKopecks(qty, cost) : null
  const previous = purchase ? purchase.unit_cost : (item?.last_purchase_price ?? null)
  const unusualPrice = Boolean(cost && !purchase && priceDiffersMuch(cost, previous))
  const unit = item?.unit?.name ?? ''

  const submit = (addAnother: boolean) =>
    form.handleSubmit((v) =>
      save
        .mutateAsync({
          id: purchase?.id ?? undefined,
          values: {
            item_id: v.item_id,
            qty: parseDecimal(v.qty, 3) ?? '0',
            unit_cost: parseDecimal(v.unit_cost, 4) ?? '0',
            date: v.date,
            comment: v.comment,
          },
        })
        .then(
          () => {
            if (purchase) toast.success('Закупівлю змінено')
            else
              toast.success('Закупівлю записано', {
                duration: onRecordUsage ? 10_000 : undefined,
                action: onRecordUsage
                  ? { label: "Записати на об'єкт", onClick: () => onRecordUsage(v.item_id) }
                  : undefined,
              })
            if (addAnother) {
              reset({ ...v, item_id: '', qty: '', unit_cost: '', comment: '' })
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
      title={purchase ? 'Змінити закупівлю' : 'Закупівля'}
      footer={
        purchase ? (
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
              Зберегти закупівлю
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
        {purchase?.used_after && (
          <div className="flex gap-2 rounded-xl bg-ochre-soft p-3.5 text-[13px] text-ochre-ink">
            <TriangleAlert className="size-4 shrink-0" />
            <span>
              Цей товар уже використовували після цієї закупівлі — зміна перерахує собівартість цих
              записів і об'єктів.
            </span>
          </div>
        )}

        <ItemPicker
          id="purchase-item"
          value={itemValue}
          onChange={(id) => setValue('item_id', id, { shouldValidate: true })}
          error={errors.item_id?.message}
          keepId={purchase?.item_id ?? undefined}
        />

        <FormField
          label={unit ? `Кількість, ${unit}` : 'Кількість'}
          htmlFor="purchase-qty"
          error={errors.qty?.message}
        >
          <Input
            id="purchase-qty"
            inputMode="decimal"
            autoComplete="off"
            {...form.register('qty')}
            aria-invalid={Boolean(errors.qty)}
          />
        </FormField>

        <div className="grid gap-1.5">
          <AmountInput
            id="purchase-cost"
            label={unit ? `Ціна за ${unit}` : 'Ціна за одиницю'}
            invalid={Boolean(errors.unit_cost)}
            {...form.register('unit_cost')}
          />
          {errors.unit_cost?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.unit_cost.message}
            </p>
          )}
          {unusualPrice && previous !== null && (
            <p className="flex items-center gap-1.5 text-[13px] text-ochre-ink">
              <TriangleAlert className="size-4" /> Ціна відрізняється від минулої (
              {formatPrice(previous)}) більше ніж на 30 % — перевірте.
            </p>
          )}
        </div>

        {total !== null && (
          <div className="flex items-center justify-between rounded-xl bg-muted/70 p-3.5 text-[13px]">
            <span>Сума закупівлі</span>
            <Money value={total} size="sm" />
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Дата" htmlFor="purchase-date" error={errors.date?.message}>
            <Input
              id="purchase-date"
              type="date"
              min="2020-01-01"
              max={todayKyiv()}
              {...form.register('date')}
            />
          </FormField>
          <FormField label="Коментар" htmlFor="purchase-comment" error={errors.comment?.message}>
            <Input
              id="purchase-comment"
              placeholder="необов'язково"
              {...form.register('comment')}
            />
          </FormField>
        </div>

        <p className="text-xs text-muted-foreground">
          Закупівля — це гроші, витрачені на склад. У прибуток вона не входить: собівартість
          з'являється, коли матеріал використали на об'єкті.
        </p>

        {errors.root?.message && (
          <p role="alert" className="text-sm text-destructive">
            {errors.root.message}
          </p>
        )}
      </form>
    </FormSheet>
  )
}
