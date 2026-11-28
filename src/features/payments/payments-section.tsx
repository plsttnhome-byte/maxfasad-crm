import { HandCoins, Pencil, Plus, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ListRow, Section, StatusPill } from '@/components/shared/blocks'
import { FormField } from '@/components/shared/fields'
import { HistoryList } from '@/components/shared/history-list'
import { ConfirmDialog } from '@/components/shared/form'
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
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import {
  type Payment,
  paymentLabels,
  useCancelPayment,
  useObjectPayments,
  usePaymentHistory,
} from './api'
import { PaymentFormSheet } from './payment-form'

/** Список оплат об'єкта: додати, змінити, скасувати, історія; скасовані — за перемикачем. */
export function PaymentsSection({ objectId, disabled }: { objectId: string; disabled?: boolean }) {
  const payments = useObjectPayments(objectId)
  const [adding, setAdding] = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)
  const [opened, setOpened] = useState<Payment | null>(null)

  const all = payments.data ?? []
  const labels = paymentLabels(all)
  const cancelledCount = all.filter((p) => p.cancelled_at).length
  const visible = showCancelled ? all : all.filter((p) => !p.cancelled_at)

  return (
    <Section
      title="Оплати"
      flush
      trailing={
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)} disabled={disabled}>
          <Plus /> Оплата
        </Button>
      }
    >
      {payments.isPending ? (
        <div className="p-4 pt-1">
          <ListSkeleton rows={2} />
        </div>
      ) : visible.length > 0 ? (
        <div className="divide-y">
          {visible.map((p) => (
            <ListRow
              key={p.id}
              icon={HandCoins}
              onClick={() => setOpened(p)}
              title={
                <span className="flex items-center gap-2">
                  {formatDate(p.date)}
                  {labels.get(p.id) && <StatusPill tone="info">{labels.get(p.id)}</StatusPill>}
                  {p.cancelled_at && <StatusPill tone="muted">Скасовано</StatusPill>}
                </span>
              }
              subtitle={p.comment || undefined}
              trailing={
                <Money
                  value={toKopecks(p.amount)}
                  sign="always"
                  tone={p.cancelled_at ? 'neutral' : 'positive'}
                  className={p.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
              }
            />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-4 text-sm text-muted-foreground">Оплат ще немає.</p>
      )}
      {cancelledCount > 0 && (
        <div className="border-t px-4 py-2">
          <Button variant="ghost" size="sm" onClick={() => setShowCancelled((v) => !v)}>
            {showCancelled ? 'Сховати скасовані' : `Показати скасовані (${cancelledCount})`}
          </Button>
        </div>
      )}
      <PaymentFormSheet open={adding} onOpenChange={setAdding} objectId={objectId} />
      <PaymentSheet
        payment={opened}
        label={opened ? labels.get(opened.id) : undefined}
        onClose={() => setOpened(null)}
      />
    </Section>
  )
}

/** Картка оплати: суми, історія змін, «Змінити», «Скасувати». */
export function PaymentSheet({
  payment,
  label,
  onClose,
}: {
  payment: Payment | null
  label?: string
  onClose: () => void
}) {
  const desktop = useIsDesktop()
  const history = usePaymentHistory(payment?.id)
  const cancel = useCancelPayment()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')

  const p = payment
  return (
    <>
      <Sheet open={Boolean(p) && !editing} onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          side={desktop ? 'right' : 'bottom'}
          className={
            desktop
              ? 'gap-4 bg-card p-5 data-[side=right]:w-[440px] data-[side=right]:sm:max-w-[440px]'
              : 'max-h-[92dvh] gap-4 rounded-t-2xl bg-card p-5'
          }
        >
          {p && (
            <>
              <SheetHeader className="p-0 pr-8">
                <SheetTitle className="font-display text-lg font-semibold">
                  Оплата {label ? `· ${label}` : ''}
                </SheetTitle>
                <SheetDescription>{formatDate(p.date)}</SheetDescription>
              </SheetHeader>
              <div className="grid gap-1">
                <Money
                  value={toKopecks(p.amount)}
                  size="xl"
                  sign="always"
                  tone={p.cancelled_at ? 'neutral' : 'positive'}
                  className={p.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
                {p.comment && <p className="text-sm">{p.comment}</p>}
                {p.cancelled_at && (
                  <p className="text-sm text-muted-foreground">
                    Скасовано {formatDate(p.cancelled_at.slice(0, 10))}
                    {p.cancel_reason ? ` · ${p.cancel_reason}` : ''}
                  </p>
                )}
              </div>

              <HistoryList
                rows={history.data ?? []}
                fields={PAYMENT_FIELDS}
                format={formatPaymentField}
              />

              {!p.cancelled_at && (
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

      <PaymentFormSheet
        open={editing}
        onOpenChange={(o) => {
          setEditing(o)
          if (!o) onClose()
        }}
        objectId={p?.object_id}
        payment={p}
      />

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={p ? `Скасувати оплату ${formatMoney(toKopecks(p.amount))}?` : 'Скасувати оплату?'}
        consequence="сума більше не рахується в «клієнт заплатив» і «надійшло грошей». Запис залишиться в історії як «скасовано»."
        confirmLabel="Скасувати оплату"
        cancelLabel="Ні"
        destructive
        pending={cancel.isPending}
        onConfirm={() =>
          p &&
          cancel.mutate(
            { id: p.id, reason },
            {
              onSuccess: () => {
                toast.success('Оплату скасовано')
                setConfirming(false)
                setReason('')
                onClose()
              },
              onError: (e) => toast.error(errorMessage(e)),
            },
          )
        }
      >
        <FormField label="Причина (необов'язково)" htmlFor="cancel-reason">
          <Input
            id="cancel-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      </ConfirmDialog>
    </>
  )
}

const PAYMENT_FIELDS: Record<string, string> = {
  amount: 'Сума',
  date: 'Дата',
  comment: 'Коментар',
  object_id: "Об'єкт",
}

const formatPaymentField = (field: string) => (field === 'object_id' ? 'інший' : undefined)
