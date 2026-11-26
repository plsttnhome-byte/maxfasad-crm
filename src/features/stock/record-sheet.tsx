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
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMoney, formatPrice, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import { type StockRow, useCancelPurchase, useCancelUsage, useItems, useRecordHistory } from './api'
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
  total_cost: 'Собівартість (перерахунок)',
  date: 'Дата',
  object_id: "Об'єкт",
  item_id: 'Товар',
  comment: 'Коментар',
}

/** Картка складського запису (закупівля або використання): суми, історія, «Змінити», «Скасувати». */
export function StockRecordSheet({
  record,
  onClose,
}: {
  record: StockRow | null
  onClose: () => void
}) {
  const desktop = useIsDesktop()
  const isPurchase = record?.kind === 'purchase'
  const history = useRecordHistory(isPurchase ? 'purchases' : 'usages', record?.id ?? undefined)
  const items = useItems()
  const cancelPurchase = useCancelPurchase()
  const cancelUsage = useCancelUsage()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')

  const r = record
  const amount = toKopecks(r?.amount ?? 0)
  const unit = r?.unit_name ?? ''
  const cancel = isPurchase ? cancelPurchase : cancelUsage

  const describe = (field: string, value: unknown) => {
    if (field === 'unit_cost') return formatPrice(value as number)
    if (field === 'total_cost' || field === 'total')
      return value === null ? '—' : formatMoney(toKopecks(value as number))
    if (field === 'qty') return `${formatQty(value as number)} ${unit}`
    if (field === 'item_id') return items.data?.find((i) => i.id === value)?.name ?? 'інший'
    if (field === 'object_id') return 'інший'
    return undefined
  }

  return (
    <>
      <Sheet open={Boolean(r) && !editing} onOpenChange={(o) => !o && onClose()}>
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
                  {isPurchase ? 'Закупівля' : "Використано на об'єкті"} · {r.item_name}
                </SheetTitle>
                <SheetDescription>
                  {formatDate(r.date ?? '')}
                  {r.object_address ? ` · ${r.object_address}` : ''}
                </SheetDescription>
              </SheetHeader>

              <div className="grid gap-1">
                <Money
                  value={isPurchase ? -amount : amount}
                  size="xl"
                  sign={isPurchase ? 'always' : 'never'}
                  className={r.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
                <p className="num text-sm">
                  {formatQty(r.qty)} {unit} × {formatPrice(r.unit_cost)}
                  {!isPurchase && ' (собівартість за одиницю)'}
                </p>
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
                fields={isPurchase ? PURCHASE_FIELDS : USAGE_FIELDS}
                format={describe}
              />

              {!r.cancelled_at && (
                <div className="mt-auto grid grid-cols-2 gap-2 pb-[env(safe-area-inset-bottom)]">
                  <Button variant="outline" size="lg" onClick={() => setConfirming(true)}>
                    <XCircle /> Скасувати
                  </Button>
                  <Button size="lg" onClick={() => setEditing(true)}>
                    <Pencil /> Змінити
                  </Button>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      {isPurchase ? (
        <PurchaseFormSheet
          open={editing}
          onOpenChange={(o) => {
            setEditing(o)
            if (!o) onClose()
          }}
          purchase={r}
        />
      ) : (
        <UsageFormSheet
          open={editing}
          onOpenChange={(o) => {
            setEditing(o)
            if (!o) onClose()
          }}
          usage={r}
        />
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={
          r
            ? `Скасувати ${isPurchase ? 'закупівлю' : 'запис'} ${formatQty(r.qty)} ${unit}?`
            : 'Скасувати?'
        }
        consequence={
          isPurchase
            ? `товар зникне зі складу (${formatMoney(amount)} більше не рахуються у «витрачено грошей»), собівартість пізніших записів перерахується. Якщо без цієї закупівлі товару колись не вистачило б — скасування не пройде.`
            : `собівартість об'єкта зменшиться на ${formatMoney(amount)}, кількість знову рахується на складі. Запис залишиться в історії як «скасовано».`
        }
        confirmLabel={isPurchase ? 'Скасувати закупівлю' : 'Скасувати запис'}
        cancelLabel="Ні"
        destructive
        pending={cancel.isPending}
        onConfirm={() =>
          r?.id &&
          cancel.mutate(
            { id: r.id, reason },
            {
              onSuccess: () => {
                toast.success(isPurchase ? 'Закупівлю скасовано' : 'Запис скасовано')
                setConfirming(false)
                setReason('')
                onClose()
              },
              onError: (e) => toast.error(errorMessage(e)),
            },
          )
        }
      >
        <FormField label="Причина (необов'язково)" htmlFor="stock-cancel-reason">
          <Input
            id="stock-cancel-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      </ConfirmDialog>
    </>
  )
}
