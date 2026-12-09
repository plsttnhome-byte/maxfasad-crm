import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField } from '@/components/shared/fields'
import { FormSheet } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fifoTake, layersWithOwn, lineTotalKopecks, unitPriceOf } from '@/lib/calc/stock'
import { errorMessage } from '@/lib/errors'
import {
  decimalToInput,
  formatDate,
  formatPrice,
  formatQty,
  parseDecimal,
  todayKyiv,
} from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import { useSettled } from '@/lib/use-settled'
import { type CalcLine, FifoSource } from './adjustment-calc'
import { WRITE_OFF_HINT } from './adjustments'
import {
  type Item,
  type StockRow,
  useAdjustmentCalc,
  useItemLayers,
  useSaveAdjustment,
  useStockHistory,
  useWriteoffPreview,
  type WriteoffPreviewArgs,
} from './api'

// число й одиниця не розриваються між рядками
const NB = ' '

const schema = z.object({
  qty: z.string().trim(),
  unit_cost: z.string().trim(),
  date: z.string().min(1, 'Вкажіть дату'),
  comment: z.string().trim().max(500, 'Не більше 500 символів'),
  /** Ціна списання введена вручну (інакше — за найстарішими закупівлями). */
  manual: z.boolean(),
})
type Values = z.infer<typeof schema>

/** «грудень» — місяць ділової дати (для підказки про прибуток). */
function monthName(date: string): string {
  const [y = 2026, m = 1] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('uk-UA', { month: 'long', timeZone: 'UTC' }).format(
    Date.UTC(y, m - 1, 1),
  )
}

/** Значення форми для нового списання або для зміни наявного. */
function initial(adjustment: StockRow | null | undefined): Values {
  if (!adjustment) return { qty: '', unit_cost: '', date: todayKyiv(), comment: '', manual: false }
  return {
    qty: decimalToInput(adjustment.qty),
    unit_cost: adjustment.price_manual ? decimalToInput(adjustment.unit_cost) : '',
    date: adjustment.date ?? todayKyiv(),
    comment: adjustment.comment ?? '',
    manual: Boolean(adjustment.price_manual),
  }
}

/**
 * «Списати зі складу»: кількість → ціна одиниці (автоматично за найстарішими закупівлями або
 * вручну) → дата (будь-яка, коли насправді зіпсувалось чи загубилось) → коментар → підсумок.
 * Списання зменшує залишок і прибуток місяця; гроші не рухаються. `adjustment` — зміна наявного:
 * товар і дата лишаються, змінюються кількість, ціна, коментар.
 */
export function AdjustmentFormSheet({
  open,
  onOpenChange,
  item,
  lastDate,
  adjustment,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: Item
  /** Дата останньої операції товару: списання раніше за неї — сума приблизна (точно порахує база). */
  lastDate: string | null
  /** Наявне списання (режим «Змінити»). */
  adjustment?: StockRow | null
}) {
  const save = useSaveAdjustment()
  // курсор у кількість одразу — лише на комп'ютері; на телефоні клавіатура не вискакує сама
  const desktop = useIsDesktop()
  const editing = Boolean(adjustment?.id)
  const today = todayKyiv()
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: initial(adjustment),
  })
  const { reset, setValue, setError, clearErrors, control, register } = form
  const [qtyText, unitCostText, date, manual] = useWatch({
    control,
    name: ['qty', 'unit_cost', 'date', 'manual'],
  })
  const layers = useItemLayers(item.id, open)
  // зміна списання: з яких закупівель воно вже взяло (щоб показати автоматичну ціну)
  const own = useAdjustmentCalc(adjustment?.id ?? undefined, open && editing)
  // зміна списання: чи є пізніші списання товару (використання, продаж, списання) — тоді більша
  // кількість може зсунути їхні партії, і точну суму порахує база
  const history = useStockHistory(item.id)
  const setManual = (on: boolean) => setValue('manual', on)

  useEffect(() => {
    if (open) reset(initial(adjustment))
  }, [open, reset, adjustment])

  const unit = item.unit?.name ?? ''
  const stock = Number(item.stock_qty)
  const qty = parseDecimal(qtyText ?? '', 3)
  const qtyNumber = qty === null ? 0 : Number(qty)
  // скільки є для цього списання: нове — поточний залишок; зміна — разом із тим, що воно вже взяло
  const available = editing ? stock + Number(adjustment?.qty ?? 0) : stock
  const after = available - qtyNumber

  // автоматична ціна — за найстарішими закупівлями (не середня). Нове списання бере нинішні
  // партії; зміна — ті самі партії, з поверненим у них тим, що списання вже взяло
  const pool = !editing
    ? (layers.data ?? null)
    : layers.data && own.data
      ? layersWithOwn(layers.data, own.data.lines, own.data.revaluations)
      : null
  const fifo = qty !== null && qtyNumber > 0 && pool ? fifoTake(pool, qty) : null
  // більше, ніж запис брав досі, коли після нього товар ще списували, або частку його ручної ціни
  // несе вже вичерпана партія — точно порахує база
  const ownQty = (own.data?.lines ?? []).reduce((sum, l) => sum + Number(l.qty), 0)
  const laterOutflow =
    !history.data ||
    history.data.some(
      (r) =>
        !r.cancelled_at &&
        r.kind !== 'purchase' &&
        r.id !== adjustment?.id &&
        ((r.date ?? '') > (adjustment?.date ?? '') ||
          (r.date === adjustment?.date && Number(r.seq) > Number(adjustment?.seq))),
    )
  const lostRevaluation = (own.data?.revaluations ?? []).some(
    (r) => !(layers.data ?? []).some((l) => l.id === r.layer_id),
  )
  // списання датою раніше за інші записи товару: партії на ту дату були інші — точно порахує база
  const backdated = !editing && Boolean(lastDate) && Boolean(date) && date < (lastDate ?? '')
  const fifoApprox =
    backdated || (editing && ((qtyNumber > ownQty + 1e-9 && laterOutflow) || lostRevaluation))
  const unitCost = parseDecimal(unitCostText ?? '', 4)

  // Партії на ту дату інші, ніж сьогодні: точну суму й джерела рахує база — та сама функція, що
  // й під час збереження, у транзакції, яку одразу відкочує. Без точної суми підтвердити не можна.
  // лише відкрита форма; зміна — коли вже відомо, що списання брало і чи є пізніші записи
  const known = !editing || (Boolean(own.data) && Boolean(history.data))
  const exactNeeded = known && fifoApprox
  const previewArgs: WriteoffPreviewArgs | null =
    open &&
    exactNeeded &&
    qty !== null &&
    qtyNumber > 0 &&
    after >= 0 &&
    Boolean(date) &&
    (!manual || unitCost !== null)
      ? {
          ...(adjustment?.id ? { id: adjustment.id } : {}),
          item_id: item.id,
          date,
          qty,
          unit_cost: manual ? unitCost : null,
        }
      : null
  const settledArgs = useSettled(previewArgs, 300)
  const settled = JSON.stringify(settledArgs) === JSON.stringify(previewArgs)
  const exact = useWriteoffPreview(settled ? previewArgs : null)
  const exactData = settled && previewArgs ? exact.data : undefined
  const exactError = settled && previewArgs && exact.isError ? errorMessage(exact.error) : null

  // автоматична частина: точна (на дату) або з нинішніх партій, коли вони і є станом на дату
  const auto: { kopecks: number; lines: CalcLine[] } | null = exactNeeded
    ? exactData
      ? {
          kopecks: toKopecks(exactData.autoTotal),
          lines: exactData.lines.map((l) => ({
            qty: l.qty,
            kopecks: toKopecks(l.value),
            layer: l.layer,
          })),
        }
      : null
    : fifo && fifo.enough
      ? { kopecks: fifo.kopecks, lines: fifo.lines }
      : null
  const autoUnit = auto && qty !== null ? unitPriceOf(auto.kopecks, qty) : null
  // середня автоматична ціна — похідна (сума / кількість), не ціна закупівлі: показувати до копійок
  const toKopecksPrice = (v: number) => Math.round(v * 100) / 100
  const value =
    qty === null || qtyNumber <= 0
      ? null
      : exactNeeded
        ? exactData
          ? toKopecks(exactData.total)
          : null
        : manual
          ? unitCost === null
            ? null
            : lineTotalKopecks(qty, unitCost)
          : auto
            ? auto.kopecks
            : null
  const waitingExact = exactNeeded && previewArgs !== null && !exactData
  const exactNote = exactData
    ? `Пораховано на ${formatDate(date)} — з урахуванням усіх записів товару до цієї дати.`
    : null

  const switchToManual = () => {
    // стартове значення — та сама автоматична ціна; далі Макс змінює її сам
    if (!unitCostText && autoUnit !== null) setValue('unit_cost', decimalToInput(autoUnit))
    setManual(true)
  }

  const submit = () =>
    form.handleSubmit((v) => {
      clearErrors()
      if (qty === null || qtyNumber <= 0) {
        setError('qty', { message: 'Вкажіть кількість більшу за 0' })
        return
      }
      if (after < 0) {
        setError('qty', { message: `На складі лише ${formatQty(available)} ${unit}` })
        return
      }
      const entered = parseDecimal(v.unit_cost, 4)
      if (manual && entered === null) {
        setError('unit_cost', {
          message: 'Вкажіть ціну одиниці, напр. 120 (0 або більше), або поверніть автоматичну ціну',
        })
        return
      }
      // заднім числом — лише з точною сумою на дату
      if (waitingExact) return
      return save
        .mutateAsync({
          id: adjustment?.id ?? undefined,
          item_id: item.id,
          date: v.date,
          reason: 'writeoff',
          qty,
          // ручна ціна — лише коли вибрана; інакше база рахує за закупівлями
          unit_cost: manual ? entered : null,
          comment: v.comment,
        })
        .then(
          () => {
            toast.success(editing ? 'Списання змінено' : `Списано ${formatQty(qtyNumber)} ${unit}`)
            onOpenChange(false)
          },
          (e: unknown) => {
            const message = errorMessage(e)
            // списання, якому на свою дату не вистачає товару, — підказати, що виправити
            setError('root', {
              message: message.startsWith('Не вистачає товару')
                ? `${message}. Перевірте дату списання: на цю дату на складі ще не було стільки товару — поставте пізнішу дату або меншу кількість.`
                : message,
            })
          },
        )
    })()

  const { errors, isSubmitting } = form.formState
  const priceLabel = `грн/${unit}`
  return (
    <FormSheet
      error={errors.root?.message}
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Змінити списання' : 'Списати зі складу'}
      description={item.name}
      footer={
        <>
          {/* компактний підсумок — завжди видно перед кнопкою */}
          {qty !== null && qtyNumber > 0 && after >= 0 && (
            <div
              role="status"
              aria-label="Підсумок"
              className="col-span-2 grid min-w-0 gap-0.5 rounded-lg bg-muted/70 px-3 py-2 text-[13px]"
            >
              <span className="font-semibold break-words">
                Буде списано {formatQty(qtyNumber)} {unit}
                {value !== null && (
                  <>
                    {' на '}
                    <Money value={value} size="sm" />
                  </>
                )}
              </span>
              {waitingExact &&
                (exactError ? (
                  <span role="alert" className="text-destructive">
                    {exactError.startsWith('Не вистачає товару')
                      ? `${exactError}. На цю дату на складі ще не було стільки товару — поставте пізнішу дату або меншу кількість.`
                      : exactError}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    Рахуємо точну суму на {formatDate(date)}…
                  </span>
                ))}
              <span className="text-muted-foreground">
                Сума зменшить прибуток за {monthName(date || today)}. Гроші не рухаються.
              </span>
            </div>
          )}
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button
            size="lg"
            // довга назва на вузькому екрані переноситься, а не вилазить за кнопку
            className="h-auto min-h-10 py-2 leading-tight whitespace-normal"
            disabled={isSubmitting || waitingExact}
            onClick={() => void submit()}
          >
            {isSubmitting ? 'Зберігаємо…' : 'Підтвердити списання'}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="text-[13px] text-muted-foreground">{WRITE_OFF_HINT}</p>

        <FormField
          label={`Скільки списати, ${unit}`}
          htmlFor="adjust-qty"
          error={errors.qty?.message}
          hint={editing ? undefined : `На складі ${formatQty(stock)} ${unit}`}
        >
          <Input
            id="adjust-qty"
            inputMode="decimal"
            autoComplete="off"
            autoFocus={desktop}
            {...register('qty')}
            aria-invalid={Boolean(errors.qty)}
          />
        </FormField>

        {/* ціна одиниці: автоматично за найстарішими закупівлями або вручну */}
        {!manual && (
          <div
            role="group"
            aria-label="Вартість одиниці"
            className="grid min-w-0 gap-1 rounded-lg border px-3.5 py-3 text-sm"
          >
            <span className="text-[13px] font-semibold text-muted-foreground">
              Вартість одиниці
            </span>
            {auto && autoUnit !== null ? (
              <>
                <span className="num text-lg font-semibold" translate="no">
                  {formatPrice(toKopecksPrice(autoUnit)).replace(' грн', '')}
                  {NB}
                  {priceLabel}
                </span>
                <span className="text-[13px] font-semibold">
                  Автоматично за найстарішими закупівлями
                </span>
                <div className="min-w-0 text-[13px] text-muted-foreground">
                  <FifoSource lines={auto.lines} unit={unit} />
                </div>
                {exactNote && (
                  <span className="text-[13px] text-muted-foreground">{exactNote}</span>
                )}
              </>
            ) : (
              <span className="text-[13px] text-muted-foreground">
                {layers.isLoading || own.isLoading || (waitingExact && !exactError)
                  ? 'Рахуємо…'
                  : 'Автоматично за найстарішими закупівлями.'}
              </span>
            )}
            <span className="text-[13px] text-muted-foreground">Можна змінити вручну.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-1 w-fit"
              onClick={switchToManual}
            >
              Змінити ціну вручну
            </Button>
          </div>
        )}

        {manual && (
          <FormField
            label={`Вартість одиниці, ${priceLabel} — введено вручну`}
            htmlFor="adjust-unit-cost"
            error={errors.unit_cost?.message}
            hint="Різницю від автоматичної ціни CRM перенесе на решту залишку товару — сума не врахується двічі."
          >
            <div className="grid gap-2">
              <Input
                id="adjust-unit-cost"
                inputMode="decimal"
                autoComplete="off"
                {...register('unit_cost')}
                aria-invalid={Boolean(errors.unit_cost)}
              />
              {/* порівняння: автоматична (за закупівлями) і ручна ціна */}
              {auto && autoUnit !== null && (
                <div
                  role="group"
                  aria-label="Автоматична ціна"
                  className="grid min-w-0 gap-0.5 rounded-lg bg-muted/60 px-3 py-2 text-[13px]"
                >
                  <span translate="no">
                    Автоматична ціна:{' '}
                    <b className="tabular-nums">
                      {formatPrice(toKopecksPrice(autoUnit)).replace(' грн', '')}
                      {NB}
                      {priceLabel}
                    </b>
                    {unitCost !== null && (
                      <>
                        {' · '}ручна:{' '}
                        <b className="tabular-nums">
                          {formatPrice(unitCost).replace(' грн', '')}
                          {NB}
                          {priceLabel}
                        </b>
                      </>
                    )}
                  </span>
                  <div className="min-w-0 text-muted-foreground">
                    <FifoSource lines={auto.lines} unit={unit} />
                  </div>
                  {exactNote && <span className="text-muted-foreground">{exactNote}</span>}
                </div>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-fit"
                onClick={() => {
                  setManual(false)
                  setValue('unit_cost', '')
                  clearErrors('unit_cost')
                }}
              >
                Повернути автоматичну ціну
              </Button>
            </div>
          </FormField>
        )}

        <div className="grid gap-3 min-[360px]:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <FormField
            label="Дата"
            htmlFor="adjust-date"
            error={errors.date?.message}
            hint={editing ? 'Дату не змінюють.' : undefined}
          >
            <Input
              id="adjust-date"
              type="date"
              min="2020-01-01"
              max={today}
              disabled={editing}
              {...register('date')}
            />
          </FormField>
          <FormField label="Коментар" htmlFor="adjust-comment" error={errors.comment?.message}>
            <Input
              id="adjust-comment"
              autoComplete="off"
              maxLength={500}
              {...register('comment')}
            />
          </FormField>
        </div>
      </form>
    </FormSheet>
  )
}
