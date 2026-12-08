import { Pencil, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { StatusPill } from '@/components/shared/blocks'
import { FormField } from '@/components/shared/fields'
import { ConfirmDialog } from '@/components/shared/form'
import { HistoryList } from '@/components/shared/history-list'
import { Money } from '@/components/shared/money'
import { ListSkeleton } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { formatPercent } from '@/lib/calc/layers'
import { saleMargin } from '@/lib/calc/sale'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMoney, formatMoneyExact, formatPrice, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import { RecordCostSources } from '../stock/adjustment-calc'
import { useClients } from '../clients/api'
import {
  activeLines,
  type HistoryRow,
  type Sale,
  saleBuyer,
  saleTotals,
  useCancelSale,
  useSale,
  useSaleHistory,
} from './api'
import { SaleFormSheet } from './sale-form'

const HEADER_FIELDS: Record<string, string> = {
  date: 'Дата',
  amount_received: 'Отримано',
  list_total: 'Разом за прайсом',
  client_id: 'Клієнт',
  buyer_name: 'Покупець',
  comment: 'Коментар',
}
const LINE_FIELDS: Record<string, string> = {
  qty: 'Кількість',
  list_price: 'Ціна',
  list_amount: 'Сума за прайсом',
  revenue: 'Частка отриманого',
  cost: 'Собівартість',
}
const MONEY = new Set(['amount_received', 'list_total', 'list_amount', 'revenue', 'cost'])

/** Картка продажу: рядки, отримано, собівартість, прибуток, історія; «Змінити», «Скасувати». */
export function SaleSheet({ saleId, onClose }: { saleId: string | null; onClose: () => void }) {
  const desktop = useIsDesktop()
  const sale = useSale(saleId)
  const s = sale.data ?? null
  const history = useSaleHistory(s)
  const clients = useClients()
  const cancel = useCancelSale()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')

  const lineById = new Map((s?.lines ?? []).map((l) => [l.id, l]))
  const describe = (field: string, value: unknown) => {
    // історія змін — точно, до копійки
    if (MONEY.has(field)) return value === null ? '—' : formatMoneyExact(toKopecks(value as number))
    if (field === 'list_price') return formatPrice(value as number)
    if (field === 'qty') return formatQty(value as number)
    if (field === 'client_id')
      return value ? (clients.data?.find((c) => c.id === value)?.name ?? 'клієнт') : '—'
    return undefined
  }
  const fieldsFor = (r: HistoryRow) => (r.table_name === 'sales' ? HEADER_FIELDS : LINE_FIELDS)
  const rowLabel = (r: HistoryRow) => {
    if (r.table_name !== 'sale_items') return undefined
    const name = lineById.get(r.record_id)?.item?.name ?? 'товар'
    const reasonText = (r.new_values as Record<string, unknown>).cancel_reason
    return r.action === 'cancel' &&
      typeof reasonText === 'string' &&
      reasonText.startsWith('Прибрано')
      ? `${name} — прибрано з продажу`
      : name
  }

  const t = s ? saleTotals(s) : null
  return (
    <>
      <Sheet open={Boolean(saleId) && !editing} onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          side={desktop ? 'right' : 'bottom'}
          className={
            desktop
              ? 'gap-4 overflow-y-auto bg-card p-5 data-[side=right]:w-[480px] data-[side=right]:sm:max-w-[480px]'
              : 'max-h-[92dvh] gap-4 overflow-y-auto rounded-t-2xl bg-card p-5'
          }
        >
          <SheetHeader className="p-0 pr-8">
            <SheetTitle className="font-display text-lg font-semibold">
              Продаж{s ? ` · ${saleBuyer(s)}` : ''}
            </SheetTitle>
            <SheetDescription>{s ? formatDate(s.date) : 'Завантаження…'}</SheetDescription>
          </SheetHeader>
          {sale.isPending && <ListSkeleton rows={2} />}
          {s && t && (
            <>
              <div className="grid gap-1">
                <Money
                  value={t.received}
                  size="xl"
                  sign="always"
                  tone={s.cancelled_at ? 'neutral' : 'positive'}
                  className={s.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
                {s.comment && <p className="text-sm">{s.comment}</p>}
                {s.cancelled_at && (
                  <p className="text-sm text-muted-foreground">
                    Скасовано {formatDate(s.cancelled_at.slice(0, 10))}
                    {s.cancel_reason ? ` · ${s.cancel_reason}` : ''}
                  </p>
                )}
              </div>

              <ul className="grid min-w-0 gap-2">
                {activeLines(s).map((l) => {
                  const revenue = toKopecks(l.revenue)
                  const cost = toKopecks(l.cost)
                  return (
                    <li
                      key={l.id}
                      className="grid min-w-0 gap-1 rounded-lg border px-3 py-2.5 text-[13px]"
                    >
                      <span className="text-sm font-semibold [overflow-wrap:anywhere]">
                        {l.item?.name}
                      </span>
                      <span className="num text-muted-foreground">
                        {formatQty(l.qty)} {l.item?.unit?.name} × {formatPrice(l.list_price)} ={' '}
                        {formatMoneyExact(toKopecks(l.list_amount))}
                      </span>
                      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
                        <span>
                          отримано <Money value={revenue} size="sm" className="text-foreground" />
                        </span>
                        <span>
                          собівартість <Money value={cost} size="sm" className="text-foreground" />
                        </span>
                        <span>
                          прибуток <Money value={revenue - cost} size="sm" tone="auto" />
                        </span>
                      </span>
                      {!s.cancelled_at && (
                        <RecordCostSources
                          column="sale_item_id"
                          id={l.id}
                          unit={l.item?.unit?.name ?? ''}
                        />
                      )}
                    </li>
                  )
                })}
              </ul>

              <dl className="grid gap-1.5 rounded-xl bg-muted/70 p-3.5 text-sm">
                <div className="flex justify-between gap-3">
                  <dt>Разом за прайсом</dt>
                  <dd>
                    <Money value={t.list} size="sm" className="font-normal" />
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{t.received < t.list ? 'Отримано (зі знижкою)' : 'Отримано'}</dt>
                  <dd>
                    <Money value={t.received} size="sm" />
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Собівартість</dt>
                  <dd>
                    <Money value={t.cost} size="sm" className="font-normal" />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t pt-1.5 font-semibold">
                  <dt>
                    Прибуток{' '}
                    <span className="text-xs font-medium text-muted-foreground">
                      маржа {formatPercent(saleMargin(t.profit, t.received))}
                    </span>
                  </dt>
                  <dd>
                    <Money value={t.profit} tone="auto" />
                  </dd>
                </div>
              </dl>
              {s.cancelled_at && (
                <StatusPill tone="muted">Скасовано — не рахується в грошах і прибутку</StatusPill>
              )}

              <HistoryList
                rows={history.data ?? []}
                fields={fieldsFor}
                format={describe}
                rowLabel={rowLabel}
              />

              {!s.cancelled_at && (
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
          {sale.isSuccess && !s && (
            <p className="text-sm text-muted-foreground">Продаж не знайдено.</p>
          )}
        </SheetContent>
      </Sheet>

      <SaleFormSheet
        open={editing}
        onOpenChange={(o) => {
          setEditing(o)
          if (!o) onClose()
        }}
        sale={s as Sale | null}
      />

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t ? `Скасувати продаж ${formatMoney(t.received)}?` : 'Скасувати продаж?'}
        consequence="товар повернеться на склад, сума більше не рахується в «надійшло грошей», прибуток з цього продажу зникне. Запис залишиться в історії як «скасовано»."
        confirmLabel="Скасувати продаж"
        cancelLabel="Ні"
        destructive
        pending={cancel.isPending}
        onConfirm={() =>
          s &&
          cancel.mutate(
            { id: s.id, reason },
            {
              onSuccess: () => {
                toast.success('Продаж скасовано')
                setConfirming(false)
                setReason('')
                onClose()
              },
              onError: (e) => {
                const message = errorMessage(e)
                if (message) toast.error(message)
              },
            },
          )
        }
      >
        <FormField label="Причина (необов'язково)" htmlFor="sale-cancel-reason">
          <Input
            id="sale-cancel-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      </ConfirmDialog>
    </>
  )
}
