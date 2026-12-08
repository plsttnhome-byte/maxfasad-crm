import { Pencil, TriangleAlert, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { FormField } from '@/components/shared/fields'
import { ConfirmDialog } from '@/components/shared/form'
import { HistoryList } from '@/components/shared/history-list'
import { Money } from '@/components/shared/money'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { errorMessage, stockErrorHint } from '@/lib/errors'
import { completedCancelText } from '@/lib/calc/corrections'
import {
  formatDate,
  formatMoney,
  formatMoneyExact,
  formatPrice,
  formatQty,
  todayKyiv,
} from '@/lib/format'
import { useObjectSummaries } from '../objects/api'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import { AdjustmentCalcBlock, RecordCostSources } from './adjustment-calc'
import { AdjustmentFormSheet } from './adjustment-form'
import { adjustReasonLabel, autoUnitPrice } from './adjustments'
import {
  type StockRow,
  useCancelAdjustment,
  useCancelPurchase,
  useCancelUsage,
  useItems,
  useRecordHistory,
} from './api'
import { PurchaseFormSheet } from './purchase-form'
import { UsageFormSheet } from './usage-form'

const PURCHASE_FIELDS: Record<string, string> = {
  qty: 'Кількість',
  unit_cost: 'Ціна',
  total: 'Сума',
  date: 'Дата',
  item_id: 'Товар',
  comment: 'Коментар',
}
const USAGE_FIELDS: Record<string, string> = {
  qty: 'Кількість',
  total_cost: 'Собівартість',
  date: 'Дата',
  object_id: "Об'єкт",
  item_id: 'Товар',
  comment: 'Коментар',
}

// списання: кількість у базі від'ємна (вибуття) — в історії без мінуса
const ADJUSTMENT_FIELDS: Record<string, string> = {
  qty: 'Кількість',
  unit_cost: 'Ціна одиниці',
  total_cost: 'Сума',
  comment: 'Коментар',
}
// старий перерахунок (прибрано з CRM, лише скасовані в історії): кількість — різниця зі знаком
const LEGACY_COUNT_FIELDS: Record<string, string> = { ...ADJUSTMENT_FIELDS, qty: 'Різниця' }

/**
 * Картка складського запису: закупівля, використання або списання («Змінити», «Скасувати»;
 * скасування коригування — з обов'язковою причиною); суми, розрахунок коригування й історія змін.
 */
export function StockRecordSheet({
  record,
  onClose,
  start,
}: {
  record: StockRow | null
  onClose: () => void
  /** Відкрити одразу форму зміни або підтвердження скасування (швидке меню рядка). */
  start?: 'edit' | 'cancel'
}) {
  const desktop = useIsDesktop()
  const isPurchase = record?.kind === 'purchase'
  const isAdjust = record?.kind === 'adjustment'
  const isLegacyCount = isAdjust && record?.reason === 'count'
  const history = useRecordHistory(
    isPurchase ? 'purchases' : isAdjust ? 'stock_adjustments' : 'usages',
    record?.id ?? undefined,
  )
  const items = useItems()
  const cancelPurchase = useCancelPurchase()
  const cancelUsage = useCancelUsage()
  const cancelAdjustment = useCancelAdjustment()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')

  const r = record
  const editingNow = editing || (start === 'edit' && Boolean(r))
  const confirmingNow = confirming || (start === 'cancel' && Boolean(r))
  const amount = toKopecks(r?.amount ?? 0)
  const unit = r?.unit_name ?? ''
  const cancel = isPurchase ? cancelPurchase : isAdjust ? cancelAdjustment : cancelUsage
  const inflow = Boolean(r?.is_inflow)
  const item = items.data?.find((i) => i.id === r?.item_id)
  // матеріал завершеного об'єкта: скасування не змінює фінальний прибуток — лише «Виправлення»
  const objects = useObjectSummaries()
  const usageOfCompleted =
    r?.kind === 'usage' &&
    Boolean(objects.data?.find((o) => o.id === r.object_id && o.completed_at))

  const describe = (
    field: string,
    value: unknown,
    _row: unknown,
    state: Record<string, unknown> | null,
  ) => {
    if (field === 'unit_cost') {
      if (value !== null) return formatPrice(value as number)
      if (!isAdjust) return '—'
      const auto = autoUnitPrice(state)
      return auto === null
        ? 'автоматично'
        : `автоматично (${formatPrice(Math.round(auto * 100) / 100)})`
    }
    if (field === 'total_cost' || field === 'total')
      // історія змін — точно, до копійки
      return value === null ? '—' : formatMoneyExact(toKopecks(value as number))
    if (field === 'qty') {
      // старий перерахунок: «−58 шт» (нестача) / «+3 шт» (надлишок), як у самій картці
      if (isLegacyCount) {
        const n = Number(value)
        return `${n < 0 ? '−' : n > 0 ? '+' : ''}${formatQty(Math.abs(n))} ${unit}`
      }
      return `${formatQty(isAdjust ? Math.abs(Number(value)) : (value as number))} ${unit}`
    }
    if (field === 'item_id') return items.data?.find((i) => i.id === value)?.name ?? 'інший'
    if (field === 'object_id') return 'інший'
    return undefined
  }

  return (
    <>
      <Sheet open={Boolean(r) && !start && !editingNow} onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          side={desktop ? 'right' : 'bottom'}
          className={
            desktop
              ? 'gap-4 overflow-y-auto bg-card p-5 data-[side=right]:w-[440px] data-[side=right]:sm:max-w-[440px]'
              : 'max-h-[92dvh] gap-4 overflow-y-auto rounded-t-2xl bg-card p-5'
          }
        >
          {r && (
            <>
              <SheetHeader className="p-0 pr-8">
                <SheetTitle className="font-display text-lg font-semibold">
                  {isPurchase
                    ? 'Закупівля'
                    : isAdjust
                      ? adjustReasonLabel(r.reason)
                      : "Використано на об'єкті"}{' '}
                  · {r.item_name}
                </SheetTitle>
                <SheetDescription>
                  {formatDate(r.date ?? '')}
                  {r.object_address ? ` · ${r.object_address}` : ''}
                </SheetDescription>
              </SheetHeader>

              <div className="grid gap-1">
                <Money
                  value={isPurchase || (isAdjust && !inflow) ? -amount : amount}
                  size="xl"
                  sign={isPurchase || isAdjust ? 'always' : 'never'}
                  className={r.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
                {isAdjust ? (
                  <AdjustmentCalcBlock row={r} />
                ) : isPurchase ? (
                  <p className="num text-sm">
                    {formatQty(r.qty)} {unit} × {formatPrice(r.unit_cost)}
                  </p>
                ) : r.cancelled_at ? (
                  // скасоване використання партій уже не тримає: лише кількість і сума на той момент
                  <p className="num text-sm">
                    {formatQty(r.qty)} {unit} — собівартість на момент скасування
                  </p>
                ) : (
                  <>
                    <p className="num text-sm">
                      Використано {formatQty(r.qty)} {unit}
                    </p>
                    <RecordCostSources column="usage_id" id={r.id} unit={unit} />
                  </>
                )}
                {r.comment && <p className="text-sm">{r.comment}</p>}
                {r.cancelled_at && (
                  <p className="text-sm text-muted-foreground">
                    Скасовано {formatDate(r.cancelled_at.slice(0, 10))}
                    {r.cancel_reason ? ` · ${r.cancel_reason}` : ''}
                  </p>
                )}
                {isPurchase && r.used_after && !r.cancelled_at && (
                  <p className="flex gap-1.5 text-[13px] text-ochre-ink">
                    <TriangleAlert className="size-4 shrink-0" />
                    Товар уже використовували після цієї закупівлі — зміна перерахує їхню
                    собівартість.
                  </p>
                )}
              </div>

              <HistoryList
                rows={history.data ?? []}
                fields={
                  isPurchase
                    ? PURCHASE_FIELDS
                    : isLegacyCount
                      ? LEGACY_COUNT_FIELDS
                      : isAdjust
                        ? ADJUSTMENT_FIELDS
                        : USAGE_FIELDS
                }
                format={describe}
              />

              {!r.cancelled_at && (
                <div className="mt-auto grid grid-cols-2 gap-2 pb-[env(safe-area-inset-bottom)]">
                  <Button variant="outline" size="lg" onClick={() => setConfirming(true)}>
                    <XCircle /> Скасувати
                  </Button>
                  <Button size="lg" onClick={() => setEditing(true)} disabled={isAdjust && !item}>
                    <Pencil /> Змінити
                  </Button>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      {isAdjust ? (
        item ? (
          <AdjustmentFormSheet
            open={editingNow}
            onOpenChange={(o) => {
              setEditing(o)
              if (!o) onClose()
            }}
            item={item}
            lastDate={null}
            adjustment={r}
          />
        ) : null
      ) : isPurchase ? (
        <PurchaseFormSheet
          open={editingNow}
          onOpenChange={(o) => {
            setEditing(o)
            if (!o) onClose()
          }}
          purchase={r}
        />
      ) : (
        <UsageFormSheet
          open={editingNow}
          onOpenChange={(o) => {
            setEditing(o)
            if (!o) onClose()
          }}
          usage={r}
        />
      )}

      <ConfirmDialog
        open={confirmingNow}
        onOpenChange={(o) => {
          setConfirming(o)
          if (!o && start === 'cancel') onClose()
        }}
        title={
          !r
            ? 'Скасувати?'
            : `Скасувати ${isPurchase ? 'закупівлю' : isAdjust ? 'списання' : 'запис'} ${formatQty(r.qty)} ${unit}?`
        }
        consequence={
          isAdjust
            ? `${formatQty(r?.qty ?? 0)} ${unit} повернеться на склад, а списання ${formatMoney(amount)} зникне з прибутку. Запис залишиться в історії як «скасовано».`
            : isPurchase
              ? `товар зникне зі складу (${formatMoney(amount)} більше не рахуються у «витрачено грошей»), собівартість пізніших записів перерахується. Якщо без цієї закупівлі товару колись не вистачило б — скасування не пройде.`
              : usageOfCompleted
                ? completedCancelText('usage', amount, todayKyiv().slice(0, 7))
                : `собівартість об'єкта зменшиться на ${formatMoney(amount)}, кількість знову рахується на складі. Запис залишиться в історії як «скасовано».`
        }
        confirmLabel={
          isPurchase ? 'Скасувати закупівлю' : isAdjust ? 'Скасувати списання' : 'Скасувати запис'
        }
        cancelLabel="Ні"
        destructive
        pending={cancel.isPending}
        onConfirm={() => {
          if (isAdjust && !reason.trim()) {
            setReasonError('Вкажіть причину скасування')
            return
          }
          if (!r?.id) return
          cancel.mutate(
            { id: r.id, reason },
            {
              onSuccess: () => {
                toast.success(
                  isPurchase
                    ? 'Закупівлю скасовано'
                    : isAdjust
                      ? 'Списання скасовано'
                      : 'Запис скасовано',
                )
                setConfirming(false)
                setReason('')
                onClose()
              },
              onError: (e) => {
                const message = isPurchase
                  ? stockErrorHint(errorMessage(e), 'purchase-cancel')
                  : errorMessage(e)
                if (message) toast.error(message)
              },
            },
          )
        }}
      >
        <FormField
          label={isAdjust ? 'Причина' : "Причина (необов'язково)"}
          htmlFor="stock-cancel-reason"
          error={isAdjust ? reasonError : undefined}
        >
          <Input
            id="stock-cancel-reason"
            value={reason}
            maxLength={500}
            aria-invalid={Boolean(isAdjust && reasonError)}
            onChange={(e) => {
              setReason(e.target.value)
              setReasonError('')
            }}
          />
        </FormField>
      </ConfirmDialog>
    </>
  )
}
