import { Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { AmountInput, ChipGroup, FormSheet } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatPercent } from '@/lib/calc/layers'
import { saleMargin } from '@/lib/calc/sale'
import { lineTotalKopecks, shortageQty } from '@/lib/calc/stock'
import { errorMessage, stockErrorHint } from '@/lib/errors'
import {
  decimalToInput,
  formatMoney,
  formatQty,
  parseDecimal,
  parseMoney,
  todayKyiv,
} from '@/lib/format'
import { kopecksToInput, toHryvnias, toKopecks } from '@/lib/money'
import { sameValue, useSettled } from '@/lib/use-settled'
import { ClientFormSheet } from '../clients/client-form'
import { useClients } from '../clients/api'
import { CostBreakdown } from '../stock/adjustment-calc'
import { toCalcLines } from '../stock/adjustments'
import { type Item, type SalePreviewArgs, useItems, useSalePreview } from '../stock/api'
import { PurchaseFormSheet } from '../stock/purchase-form'
import { activeLines, type Sale, useLastSalePrices, useSaveSale } from './api'

type Buyer = 'retail' | 'client' | 'name'
type Line = { key: string; item_id: string; qty: string; price: string }

const newId = (): string => crypto.randomUUID()
const emptyLine = (itemId = ''): Line => ({ key: newId(), item_id: itemId, qty: '', price: '' })

/** Ціна за замовчуванням: з картки товару, інакше з останнього продажу. */
function defaultPrice(item: Item | undefined, lastPrices: Map<string, number> | undefined): string {
  if (!item) return ''
  const price = item.default_sale_price ?? lastPrices?.get(item.id) ?? null
  return price === null ? '' : decimalToInput(price)
}

/**
 * Продаж: товари → кількість → «Фактично отримано». Лише оплачений; знижка — меншою сумою.
 * Покупець: клієнт, ім'я текстом або роздріб (взаємовиключно). Зміна — та сама форма.
 */
export function SaleFormSheet({
  open,
  onOpenChange,
  sale,
  itemId,
  clientId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  sale?: Sale | null
  itemId?: string
  clientId?: string
}) {
  const save = useSaveSale()
  const items = useItems()
  const clients = useClients()
  const lastPrices = useLastSalePrices()

  const [saleId, setSaleId] = useState(newId)
  const [buyer, setBuyer] = useState<Buyer>('retail')
  const [clientValue, setClientValue] = useState('')
  const [buyerName, setBuyerName] = useState('')
  const [lines, setLines] = useState<Line[]>([emptyLine()])
  const [received, setReceived] = useState('')
  const [receivedTouched, setReceivedTouched] = useState(false)
  const [date, setDate] = useState(todayKyiv())
  const [comment, setComment] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [creatingClient, setCreatingClient] = useState(false)
  const [buyingFor, setBuyingFor] = useState<string | null>(null)

  // Під час відкриття — заповнити форму (стан змінюється в рендері, не в ефекті)
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const openKey = open ? (sale?.id ?? `new:${itemId ?? ''}:${clientId ?? ''}`) : null
  if (openKey !== openedFor) {
    setOpenedFor(openKey)
    if (openKey) {
      setError(null)
      setShowErrors(false)
      if (sale) {
        setSaleId(sale.id)
        setBuyer(sale.client_id ? 'client' : sale.buyer_name ? 'name' : 'retail')
        setClientValue(sale.client_id ?? '')
        setBuyerName(sale.buyer_name)
        setLines(
          activeLines(sale).map((l) => ({
            key: l.id,
            item_id: l.item_id,
            qty: decimalToInput(l.qty),
            price: decimalToInput(l.list_price),
          })),
        )
        setReceived(kopecksToInput(toKopecks(sale.amount_received)))
        setReceivedTouched(true)
        setDate(sale.date)
        setComment(sale.comment)
      } else {
        setSaleId(newId())
        setBuyer(clientId ? 'client' : 'retail')
        setClientValue(clientId ?? '')
        setBuyerName('')
        const item = items.data?.find((i) => i.id === itemId)
        setLines([{ ...emptyLine(itemId ?? ''), price: defaultPrice(item, lastPrices.data) }])
        setReceived('')
        setReceivedTouched(false)
        setDate(todayKyiv())
        setComment('')
      }
    }
  }

  const itemById = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data])
  // Кількість кожного товару в цьому продажі до зміни — вона повернеться на склад під час зміни
  const originalQty = useMemo(() => {
    const m = new Map<string, number>()
    if (sale && !sale.cancelled_at)
      for (const l of activeLines(sale)) m.set(l.item_id, Number(l.qty))
    return m
  }, [sale])

  // Розрахунки рядків
  const calc = lines.map((l) => {
    const item = itemById.get(l.item_id)
    const qty = parseDecimal(l.qty, 3)
    const price = parseDecimal(l.price, 2)
    const qtyOk = qty !== null && Number(qty) > 0
    const listAmount = qtyOk && price !== null ? lineTotalKopecks(qty, price) : 0
    const available = Number(item?.stock_qty ?? 0) + (originalQty.get(l.item_id) ?? 0)
    const shortage = item && qtyOk ? shortageQty(qty, available) : 0
    return { item, qty, price, qtyOk, listAmount, available, shortage }
  })
  const listTotal = calc.reduce((s, c) => s + c.listAmount, 0)
  const receivedK = receivedTouched ? parseMoney(received) : listTotal
  const receivedText = receivedTouched ? received : listTotal ? kopecksToInput(listTotal) : ''
  // Точна собівартість за FIFO на дату продажу — від бази (та сама функція, що й під час збереження,
  // у транзакції, яку база відкочує). Поки її немає — жодної середньої чи приблизної суми.
  const allLinesOk =
    lines.length > 0 &&
    calc.every(
      (c, i) => Boolean(lines[i]?.item_id) && c.qtyOk && c.price !== null && c.shortage === 0,
    )
  const previewArgs: SalePreviewArgs | null =
    open && allLinesOk && date
      ? {
          id: saleId,
          is_new: !sale,
          date,
          lines: lines.map((l, i) => ({
            item_id: l.item_id,
            qty: calc[i]?.qty ?? '0',
            list_price: calc[i]?.price ?? '0',
          })),
        }
      : null
  const settledArgs = useSettled(previewArgs, 300)
  const settled = previewArgs !== null && sameValue(settledArgs, previewArgs)
  const exact = useSalePreview(settled ? previewArgs : null)
  const exactData = settled ? exact.data : undefined
  const exactError =
    settled && exact.isError ? stockErrorHint(errorMessage(exact.error), 'sale') : null
  const exactByItem = new Map((exactData?.items ?? []).map((x) => [x.item_id, x]))
  const costTotal = exactData ? toKopecks(exactData.total) : null
  const profit = receivedK === null || costTotal === null ? null : receivedK - costTotal
  const diff = receivedK === null ? 0 : receivedK - listTotal
  const usedItems = new Set(lines.map((l) => l.item_id).filter(Boolean))
  const anyShortage = calc.some((c) => c.shortage > 0)

  const choices = (current: string) =>
    (items.data ?? []).filter(
      (i) =>
        (!i.archived_at || originalQty.has(i.id)) && (i.id === current || !usedItems.has(i.id)),
    )

  const updateLine = (key: string, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const pickItem = (key: string, id: string) =>
    updateLine(key, { item_id: id, price: defaultPrice(itemById.get(id), lastPrices.data) })

  const resetForNext = () => {
    setSaleId(newId())
    setLines([emptyLine()])
    setReceived('')
    setReceivedTouched(false)
    setComment('')
    setShowErrors(false)
  }

  const submit = (addAnother: boolean) => {
    setShowErrors(true)
    setError(null)
    const invalidLine = calc.some((c, i) => !lines[i]?.item_id || !c.qtyOk || c.price === null)
    if (lines.length === 0 || invalidLine)
      return setError('Перевірте товари: товар, кількість і ціну в кожному рядку')
    if (anyShortage)
      return setError('Не вистачає товару на складі — змініть кількість або додайте закупівлю')
    if (receivedK === null || receivedK < 0)
      return setError('Вкажіть, скільки фактично отримано, напр. 3750 або 3 750,50')
    if (buyer === 'client' && !clientValue) return setError('Виберіть клієнта')
    if (buyer === 'name' && !buyerName.trim()) return setError("Вкажіть ім'я покупця")
    save.mutate(
      {
        id: saleId,
        isNew: !sale,
        date,
        client_id: buyer === 'client' ? clientValue : null,
        buyer_name: buyer === 'name' ? buyerName.trim() : '',
        amount_received: toHryvnias(receivedK),
        comment: comment.trim(),
        lines: lines.map((l, i) => ({
          item_id: l.item_id,
          qty: calc[i]?.qty ?? '0',
          list_price: calc[i]?.price ?? '0',
        })),
      },
      {
        onSuccess: () => {
          toast.success(sale ? 'Продаж змінено' : 'Продаж записано')
          if (addAnother) resetForNext()
          else onOpenChange(false)
        },
        onError: (e) => setError(stockErrorHint(errorMessage(e), 'sale')),
      },
    )
  }

  const activeClients = (clients.data ?? []).filter(
    (c) => !c.archived_at || c.id === sale?.client_id,
  )

  return (
    <>
      <FormSheet
        error={error}
        open={open && !creatingClient && !buyingFor}
        onOpenChange={onOpenChange}
        title={sale ? 'Змінити продаж' : 'Продаж'}
        footer={
          sale ? (
            <>
              <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
                Скасувати
              </Button>
              <Button size="lg" disabled={save.isPending} onClick={() => submit(false)}>
                Зберегти
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="lg"
                disabled={save.isPending}
                onClick={() => submit(true)}
              >
                Зберегти й додати ще
              </Button>
              <Button size="lg" disabled={save.isPending} onClick={() => submit(false)}>
                Зберегти продаж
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
            submit(false)
          }}
        >
          <div className="grid gap-3">
            <span className="text-[13px] font-semibold text-muted-foreground">Товари</span>
            {lines.map((l, i) => {
              const c = calc[i]
              if (!c) return null
              const unit = c.item?.unit?.name ?? ''
              return (
                <div key={l.key} className="grid min-w-0 gap-2 rounded-xl border bg-card p-3">
                  <div className="flex min-w-0 gap-2">
                    <NativeSelect
                      aria-label={`Товар ${i + 1}`}
                      value={l.item_id}
                      onChange={(e) => pickItem(l.key, e.target.value)}
                      aria-invalid={showErrors && !l.item_id}
                    >
                      <option value="" disabled>
                        Виберіть товар
                      </option>
                      {choices(l.item_id).map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name} · {formatQty(it.stock_qty)} {it.unit?.name ?? ''}
                        </option>
                      ))}
                    </NativeSelect>
                    {lines.length > 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="shrink-0"
                        aria-label={`Прибрати товар ${i + 1}`}
                        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <FormField
                      label={unit ? `Кількість, ${unit}` : 'Кількість'}
                      htmlFor={`sale-qty-${l.key}`}
                    >
                      <Input
                        id={`sale-qty-${l.key}`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={l.qty}
                        onChange={(e) => updateLine(l.key, { qty: e.target.value })}
                        aria-invalid={(showErrors && !c.qtyOk) || c.shortage > 0}
                      />
                    </FormField>
                    <FormField label="Ціна, грн" htmlFor={`sale-price-${l.key}`}>
                      <Input
                        id={`sale-price-${l.key}`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={l.price}
                        onChange={(e) => updateLine(l.key, { price: e.target.value })}
                        aria-invalid={showErrors && c.price === null}
                      />
                    </FormField>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                    <span>{c.item ? `На складі: ${formatQty(c.available)} ${unit}` : ' '}</span>
                    <span>
                      Сума <Money value={c.listAmount} size="sm" className="text-foreground" />
                    </span>
                  </div>
                  {exactByItem.get(l.item_id) && (
                    <div
                      aria-label={`Собівартість: товар ${i + 1}`}
                      role="group"
                      className="grid min-w-0 gap-1 rounded-lg bg-muted/60 px-2.5 py-2 text-[13px]"
                    >
                      <span className="flex items-baseline justify-between gap-3 font-semibold">
                        Собівартість — за найстарішими закупівлями
                        <Money value={toKopecks(exactByItem.get(l.item_id)!.cost)} size="sm" />
                      </span>
                      <div className="text-muted-foreground">
                        <CostBreakdown
                          lines={toCalcLines(exactByItem.get(l.item_id)!.lines)}
                          unit={unit}
                        />
                      </div>
                    </div>
                  )}
                  {c.shortage > 0 && c.qty && (
                    <div className="grid gap-2 rounded-lg bg-ochre-soft p-2.5 text-[13px] text-ochre-ink">
                      <span className="flex items-center gap-2 font-semibold">
                        <TriangleAlert className="size-4 shrink-0" /> Є {formatQty(c.available)},
                        вказано {formatQty(c.qty)} {unit}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={c.available <= 0}
                          onClick={() => updateLine(l.key, { qty: decimalToInput(c.available) })}
                        >
                          Продати {formatQty(c.available)}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setBuyingFor(l.item_id)}
                        >
                          Додати закупівлю
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            <Button
              type="button"
              variant="outline"
              className="w-fit"
              onClick={() => setLines((ls) => [...ls, emptyLine()])}
            >
              <Plus /> Додати товар
            </Button>
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Разом за прайсом</span>
              <Money value={listTotal} size="sm" />
            </div>
            <AmountInput
              id="sale-received"
              label="Фактично отримано"
              value={receivedText}
              invalid={showErrors && receivedK === null}
              onChange={(e) => {
                setReceivedTouched(true)
                setReceived(e.target.value)
              }}
            />
            {receivedK !== null && listTotal > 0 && diff < 0 && (
              <p className="text-[13px] text-muted-foreground">
                Знижка {formatMoney(-diff)} ({formatPercent(saleMargin(-diff, listTotal))})
              </p>
            )}
            {receivedK !== null && diff > 0 && (
              <p className="text-[13px] text-ochre-ink">
                Отримано на {formatMoney(diff)} більше за прайс
              </p>
            )}
            {receivedTouched && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-fit"
                onClick={() => {
                  setReceivedTouched(false)
                  setReceived('')
                }}
              >
                Як за прайсом
              </Button>
            )}
          </div>

          {previewArgs && listTotal > 0 && profit === null && (
            <p
              role={exactError ? 'alert' : undefined}
              className={`rounded-xl bg-muted/70 p-3.5 text-[13px] ${exactError ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {exactError ?? 'Рахуємо собівартість…'}
            </p>
          )}
          {profit !== null && costTotal !== null && listTotal > 0 && (
            <div className="grid gap-1.5 rounded-xl bg-muted/70 p-3.5 text-[13px]">
              <div className="flex justify-between gap-3">
                <span>Собівартість</span>
                <Money value={costTotal} size="sm" className="font-normal" />
              </div>
              <div className="flex justify-between gap-3 font-semibold">
                <span>
                  Прибуток{' '}
                  <span className="font-normal text-muted-foreground">
                    маржа {formatPercent(saleMargin(profit, receivedK))}
                  </span>
                </span>
                <Money value={profit} size="sm" tone="auto" />
              </div>
            </div>
          )}

          <ChipGroup<Buyer>
            label="Покупець"
            options={[
              { value: 'retail', label: 'Роздріб' },
              { value: 'client', label: 'Клієнт' },
              { value: 'name', label: "Ім'я" },
            ]}
            value={buyer}
            onChange={setBuyer}
          />
          {buyer === 'client' && (
            <div className="flex min-w-0 gap-2">
              <NativeSelect
                aria-label="Клієнт"
                value={clientValue}
                onChange={(e) => setClientValue(e.target.value)}
                aria-invalid={showErrors && !clientValue}
              >
                <option value="" disabled>
                  Виберіть клієнта
                </option>
                {activeClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="shrink-0"
                onClick={() => setCreatingClient(true)}
              >
                + Новий
              </Button>
            </div>
          )}
          {buyer === 'name' && (
            <Input
              aria-label="Ім'я покупця"
              placeholder="напр. Сусід Петро"
              maxLength={200}
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
              aria-invalid={showErrors && !buyerName.trim()}
            />
          )}

          <div className="grid grid-cols-2 gap-3">
            <FormField label="Дата" htmlFor="sale-date">
              <Input
                id="sale-date"
                type="date"
                min="2020-01-01"
                max={todayKyiv()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </FormField>
            <FormField label="Коментар" htmlFor="sale-comment">
              <Input
                id="sale-comment"
                placeholder="необов'язково"
                maxLength={500}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </FormField>
          </div>

          <p className="text-xs text-muted-foreground">
            Продаж — лише оплачений: «Фактично отримано» йде в «надійшло грошей» у день продажу.
          </p>
        </form>
      </FormSheet>

      <ClientFormSheet
        open={creatingClient}
        onOpenChange={setCreatingClient}
        onSaved={(id) => {
          setClientValue(id)
          setBuyer('client')
        }}
      />
      <PurchaseFormSheet
        open={Boolean(buyingFor)}
        onOpenChange={(o) => !o && setBuyingFor(null)}
        itemId={buyingFor ?? undefined}
      />
    </>
  )
}
