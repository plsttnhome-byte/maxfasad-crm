import { zodResolver } from '@hookform/resolvers/zod'
import { Info, Lock, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { FormSheet, ImpactNote } from '@/components/shared/form'
import { LayerBar } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatMarkupPercent, percentToInput } from '@/lib/calc/markup'
import { shortageQty } from '@/lib/calc/stock'
import { errorMessage, stockErrorHint } from '@/lib/errors'
import {
  decimalToInput,
  formatCount,
  formatDate,
  formatMoneyExact,
  formatQty,
  parseDecimal,
  todayKyiv,
} from '@/lib/format'
import { toHryvnias, toKopecks } from '@/lib/money'
import { sameValue, useSettled } from '@/lib/use-settled'
import { CostBreakdown } from './adjustment-calc'
import { toCalcLines } from './adjustments'
import { objectState, useObjectSummaries, objectLabel } from '../objects/api'
import { useDefaultMarkup } from '../settings/api'
import { MarkupWayField } from '../objects/markup-way'
import { parseWay, wayOfRecord } from '../objects/markup-way-calc'
import {
  type StockRow,
  type UsagePreviewArgs,
  useItems,
  useObjectUsages,
  useSaveUsage,
  useUsagePreview,
} from './api'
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
  // націнка цього запису; перевіряється під час збереження (потрібна лише на об'єкті з націнкою)
  markup: z.string(),
  // спосіб: відсоток або ціна для клієнта за одиницю (міграція 20261215090000)
  way: z.enum(['percent', 'price']),
})
type Values = z.infer<typeof schema>

/**
 * «Використано на об'єкті»: об'єкт → товар → фактична кількість.
 * Кожне збереження нової форми — окремий запис (той самий товар на об'єкті можна записувати
 * кілька разів); уже записане лише показується довідкою. «Змінити» — лише відкритий запис.
 * Не вистачає на складі → «Є 12, вказано 15» → «Записати 12» / «Додати закупівлю» / «Скасувати».
 */
const RECORD_FORMS = { one: 'запис', few: 'записи', many: 'записів' }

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
      markup: '',
      way: 'percent',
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
            markup: '',
            way: 'percent',
          }
        : {
            object_id: objectId ?? '',
            item_id: itemId ?? '',
            qty: '',
            date: todayKyiv(),
            comment: '',
            markup: '',
            way: 'percent',
          },
    )
  }, [open, usage, objectId, itemId, reset])

  const [objectValue, itemValue, qtyValue, dateValue, markupValue, wayValue] = useWatch({
    control,
    name: ['object_id', 'item_id', 'qty', 'date', 'markup', 'way'],
  })
  const objectUsages = useObjectUsages(objectValue || undefined)
  // запис, що змінюється, з таблиці (там його відсоток); у формі зміни він — на початковому об'єкті
  const ownUsages = useObjectUsages(usage?.object_id ?? undefined)
  const ownRecord = usage ? (ownUsages.data ?? []).find((u) => u.id === usage.id) : undefined
  const defaultMarkup = useDefaultMarkup()
  const item = (items.data ?? []).find((i) => i.id === itemValue)
  const unit = item?.unit?.name ?? ''

  // Уже записане цього товару на цьому об'єкті — лише довідка для нової форми (нічого не змінює)
  const already = useMemo(() => {
    if (usage) return null
    const rows = (objectUsages.data ?? []).filter((u) => u.item_id === itemValue && !u.cancelled_at)
    if (rows.length === 0) return null
    return { count: rows.length, qty: rows.reduce((sum, u) => sum + Number(u.qty), 0) }
  }, [usage, objectUsages.data, itemValue])
  // Запис, що змінюється, — лише відкритий для зміни; нова форма завжди створює новий запис
  const target = usage
    ? {
        id: usage.id ?? '',
        item_id: usage.item_id,
        qty: usage.qty,
        cost: usage.amount,
        object_id: usage.object_id,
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
  // націнка — лише на об'єкті, де матеріали оплачуються окремо (не старий розрахунок)
  // спосіб ціни для клієнта — у кожного запису на будь-якому об'єкті (міграція 20261215150000)
  const billed = Boolean(summary)

  // спосіб і значення в полі: зміна запису — його власні (відсоток або ціна); новий запис — типовий
  // відсоток з Налаштувань. Лише поки поле не чіпали (setValue, не reset), введене не перезаписується.
  const start =
    usage && ownRecord
      ? wayOfRecord(ownRecord)
      : !usage && defaultMarkup.data !== null && defaultMarkup.data !== undefined
        ? { way: 'percent' as const, text: percentToInput(defaultMarkup.data) }
        : null
  const startWay = start?.way
  const startText = start?.text
  useEffect(() => {
    if (!open || startWay === undefined || startText === undefined || startText === '') return
    if (form.getFieldState('markup').isDirty || form.getValues('markup') !== '') return
    setValue('way', startWay)
    setValue('markup', startText)
  }, [open, startWay, startText, form, setValue])
  const way = { way: wayValue ?? 'percent', text: markupValue ?? '' }

  // Матеріал завершеного об'єкта: змінюється лише кількість; різниця собівартості — виправлення
  const completedObject = usage
    ? (objects.data ?? []).find((o) => o.id === usage.object_id && o.completed_at)
    : undefined
  const locked = Boolean(completedObject && usage && !usage.cancelled_at)

  // Точна собівартість за FIFO на дату запису — від бази (та сама функція, що й під час збереження,
  // у транзакції, яку база відкочує). Поки її немає — жодної середньої чи приблизної суми.
  const previewArgs: UsagePreviewArgs | null =
    open && qty && Number(qty) > 0 && shortage === 0 && item
      ? {
          ...(target?.id ? { id: target.id } : {}),
          object_id: (locked ? usage?.object_id : objectValue) ?? '',
          item_id: itemValue,
          date: (locked ? usage?.date : dateValue) ?? '',
          qty,
          // завершений об'єкт: як і збереження — з коментарем самого запису (змінюється лише кількість)
          comment: locked ? (usage?.comment ?? '') : '',
        }
      : null
  const ready = previewArgs !== null && Boolean(previewArgs.object_id && previewArgs.date)
  const settledArgs = useSettled(ready ? previewArgs : null, 300)
  const settled = ready && sameValue(settledArgs, previewArgs)
  const exact = useUsagePreview(settled ? previewArgs : null)
  const exactData = settled ? exact.data : undefined
  const exactError =
    settled && exact.isError ? stockErrorHint(errorMessage(exact.error), 'usage') : null
  const estimate = exactData ? toKopecks(exactData.total) : null

  const replaced = target && target.object_id === objectValue ? toKopecks(target.cost) : 0
  const materialsBefore = toKopecks(summary?.materials_total ?? 0)
  const expensesK = toKopecks(summary?.expenses_total ?? 0)
  const materialsAfter = materialsBefore - replaced + (estimate ?? 0)
  // загальна сума для клієнта не змінюється від матеріалів: прибуток = сума − закупівля − витрати,
  // тож новий матеріал зменшує прибуток на свою закупівлю (заробіток на ньому вже всередині суми)
  const priceK = !summary || summary.price === null ? null : toKopecks(summary.total_price)
  const profitBefore = priceK === null ? null : priceK - materialsBefore - expensesK
  const profitAfter = priceK === null ? null : priceK - materialsAfter - expensesK

  const correction = locked && usage && estimate !== null ? toKopecks(usage.amount) - estimate : 0

  // Захист від подвійного натискання «Зберегти» (і Enter): поки збереження триває, повторне
  // ігнорується — одне підтвердження = один запис.
  const saving = useRef(false)
  const submit = (addAnother: boolean) => {
    if (saving.current) return Promise.resolve()
    saving.current = true
    return submitOnce(addAnother).finally(() => {
      saving.current = false
    })
  }
  const submitOnce = (addAnother: boolean) =>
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
            (error: unknown) =>
              form.setError('root', { message: stockErrorHint(errorMessage(error), 'usage') }),
          )
      }
      // спосіб запису: на об'єкті з націнкою — з поля (порожнє — база візьме спосіб запису чи типовий %)
      const chosen =
        billed && v.markup.trim() !== '' ? parseWay({ way: v.way, text: v.markup }) : undefined
      if (chosen === null) {
        form.setError('markup', {
          message:
            v.way === 'percent'
              ? 'Від 0 до 1000, до двох знаків: 30 або 12,5'
              : 'Ціна у форматі 400 або 400,50',
        })
        return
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
            ...(chosen === undefined
              ? {}
              : chosen.unitPrice !== null
                ? { client_unit_price: toHryvnias(chosen.unitPrice) }
                : { markup_percent: chosen.percent }),
          },
        })
        .then(
          () => {
            toast.success(target ? 'Кількість змінено' : "Записано на об'єкт")
            if (addAnother) {
              // наступний запис — знову з типовою націнкою (а не з відсотком попереднього)
              reset({
                ...v,
                item_id: '',
                qty: '',
                comment: '',
                markup: percentToInput(defaultMarkup.data ?? null),
                way: 'percent',
              })
            } else onOpenChange(false)
          },
          (error: unknown) =>
            form.setError('root', { message: stockErrorHint(errorMessage(error), 'usage') }),
        )
    })()

  const { errors, isSubmitting } = form.formState
  return (
    <>
      <FormSheet
        error={errors.root?.message}
        open={open && !buying}
        onOpenChange={onOpenChange}
        title={
          locked
            ? "Змінити кількість (об'єкт завершено)"
            : usage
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
                      {objectLabel(o)}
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

          {already && (
            <p className="flex gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
              <Info className="size-4 shrink-0" />
              <span>
                На цьому об'єкті вже записано {formatQty(already.qty)} {unit} (
                {formatCount(already.count, RECORD_FORMS)}). Нова кількість додасться окремим
                записом.
              </span>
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

          {/* націнка — одразу під кількістю: товар → кількість → відсоток → сума для клієнта */}
          {billed && !locked && (
            <MarkupWayField
              id="usage-markup"
              label="Ціна для клієнта: відсоток або сума"
              value={way}
              onChange={(v) => {
                setValue('way', v.way, { shouldDirty: true })
                setValue('markup', v.text, { shouldDirty: true })
                form.clearErrors('markup')
              }}
              cost={estimate}
              qty={Number(qty ?? 0)}
              unit={unit}
              invalid={Boolean(errors.markup)}
              error={errors.markup?.message}
            />
          )}
          {locked &&
            ownRecord &&
            (ownRecord.markup_percent !== null || ownRecord.client_unit_price !== null) && (
              <p className="text-[13px] text-muted-foreground">
                {ownRecord.client_unit_price !== null
                  ? `Ціна для клієнта ${formatMoneyExact(toKopecks(ownRecord.client_unit_price))} за ${unit || 'одиницю'}`
                  : `Націнка ${formatMarkupPercent(Number(ownRecord.markup_percent))}`}{' '}
                — зафіксовано при завершенні; ціна для клієнта не зміниться.
              </p>
            )}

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

          {ready && (
            <section
              aria-label="Собівартість"
              className="grid min-w-0 gap-1 rounded-xl bg-muted/70 p-3.5 text-[13px]"
            >
              {exactData ? (
                <>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold">
                      Собівартість — за найстарішими закупівлями
                    </span>
                    <Money value={toKopecks(exactData.total)} size="sm" />
                  </div>
                  <div className="text-muted-foreground">
                    <CostBreakdown lines={toCalcLines(exactData.lines)} unit={unit} />
                  </div>
                </>
              ) : exactError ? (
                <span role="alert" className="text-destructive">
                  {exactError}
                </span>
              ) : (
                <span className="text-muted-foreground">Рахуємо собівартість…</span>
              )}
            </section>
          )}

          {locked && item && qty && estimate !== null && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/70 p-3.5 text-[13px]">
              <span>Виправлення поточного місяця</span>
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

              {summary &&
                profitBefore !== null &&
                profitAfter !== null &&
                item &&
                qty &&
                estimate !== null && (
                  <ImpactNote
                    title="Прибуток об'єкта після збереження"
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
        </form>
      </FormSheet>
      <PurchaseFormSheet open={buying} onOpenChange={setBuying} itemId={itemValue || undefined} />
    </>
  )
}
