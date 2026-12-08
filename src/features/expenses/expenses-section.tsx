import { Pencil, XCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { StatusPill } from '@/components/shared/blocks'
import { FormField } from '@/components/shared/fields'
import { ConfirmDialog } from '@/components/shared/form'
import { HistoryList } from '@/components/shared/history-list'
import { Money } from '@/components/shared/money'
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
import { completedCancelText } from '@/lib/calc/corrections'
import { formatDate, formatMoneyExact, todayKyiv } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import { useObjectSummaries } from '../objects/api'
import type { DictRow } from '../settings/api'
import { type Expense, expenseCategoryLabel, useCancelExpense, useExpenseHistory } from './api'
import { ExpenseFormSheet } from './expense-form'

const EXPENSE_FIELDS: Record<string, string> = {
  amount: 'Сума',
  date: 'Дата',
  category_id: 'Категорія',
  category_name: 'Разова назва',
  object_id: "Об'єкт",
  title: 'Що купили',
  comment: 'Коментар',
}

/** Картка витрати: сума, історія змін, «Змінити», «Скасувати». */
export function ExpenseSheet({
  expense,
  categories,
  onClose,
  start,
}: {
  expense: Expense | null
  categories: Map<string, DictRow>
  onClose: () => void
  /** Відкрити одразу форму зміни або підтвердження скасування (швидке меню рядка). */
  start?: 'edit' | 'cancel'
}) {
  const desktop = useIsDesktop()
  const history = useExpenseHistory(expense?.id)
  const summaries = useObjectSummaries()
  const cancel = useCancelExpense()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')

  const e = expense
  const editingNow = editing || (start === 'edit' && Boolean(e))
  const confirmingNow = confirming || (start === 'cancel' && Boolean(e))
  const object = e?.object_id ? summaries.data?.find((o) => o.id === e.object_id) : undefined
  const describeField = (field: string, value: unknown) => {
    if (field === 'category_id') {
      if (value === null || value === undefined) return 'разова'
      return categories.get(String(value))?.name ?? 'інша'
    }
    if (field === 'object_id') {
      if (!value) return "без об'єкта"
      return summaries.data?.find((o) => o.id === value)?.address ?? 'інший'
    }
    return undefined
  }

  return (
    <>
      <Sheet open={Boolean(e) && !start && !editingNow} onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          side={desktop ? 'right' : 'bottom'}
          className={
            desktop
              ? 'gap-4 bg-card p-5 data-[side=right]:w-[440px] data-[side=right]:sm:max-w-[440px]'
              : 'max-h-[92dvh] gap-4 overflow-y-auto rounded-t-2xl bg-card p-5'
          }
        >
          {e && (
            <>
              <SheetHeader className="p-0 pr-8">
                <SheetTitle className="font-display text-lg font-semibold">
                  Витрата · {expenseCategoryLabel(e, categories)}
                  {e.category_id === null && (
                    <>
                      {' '}
                      <StatusPill tone="info">разова</StatusPill>
                    </>
                  )}
                </SheetTitle>
                <SheetDescription>
                  {formatDate(e.date)} · {object ? object.address : "без об'єкта"}
                </SheetDescription>
              </SheetHeader>
              <div className="grid gap-1">
                <Money
                  value={-toKopecks(e.amount)}
                  size="xl"
                  exact
                  sign="always"
                  className={e.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
                {e.title && <p className="text-sm font-semibold">{e.title}</p>}
                {e.comment && <p className="text-sm">{e.comment}</p>}
                {e.cancelled_at && (
                  <p className="text-sm text-muted-foreground">
                    Скасовано {formatDate(e.cancelled_at.slice(0, 10))}
                    {e.cancel_reason ? ` · ${e.cancel_reason}` : ''}
                  </p>
                )}
              </div>

              <HistoryList
                rows={history.data ?? []}
                fields={EXPENSE_FIELDS}
                format={describeField}
              />

              {!e.cancelled_at && (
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

      <ExpenseFormSheet
        open={editingNow}
        onOpenChange={(o) => {
          setEditing(o)
          if (!o) onClose()
        }}
        expense={e}
      />

      <ConfirmDialog
        open={confirmingNow}
        onOpenChange={(o) => {
          setConfirming(o)
          if (!o && start === 'cancel') onClose()
        }}
        title={
          e ? `Скасувати витрату ${formatMoneyExact(toKopecks(e.amount))}?` : 'Скасувати витрату?'
        }
        consequence={
          e && object?.completed_at
            ? completedCancelText('expense', toKopecks(e.amount), todayKyiv().slice(0, 7))
            : e?.object_id
              ? "сума більше не рахується в собівартості об'єкта і «витрачено грошей» — прибуток об'єкта зросте. Запис залишиться в історії як «скасовано»."
              : 'сума більше не рахується у «витрачено грошей» і загальних витратах місяця. Запис залишиться в історії як «скасовано».'
        }
        confirmLabel="Скасувати витрату"
        cancelLabel="Ні"
        destructive
        pending={cancel.isPending}
        onConfirm={() =>
          e &&
          cancel.mutate(
            { id: e.id, reason },
            {
              onSuccess: () => {
                toast.success('Витрату скасовано')
                setConfirming(false)
                setReason('')
                onClose()
              },
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
      >
        <FormField label="Причина (необов'язково)" htmlFor="expense-cancel-reason">
          <Input
            id="expense-cancel-reason"
            value={reason}
            maxLength={500}
            onChange={(ev) => setReason(ev.target.value)}
          />
        </FormField>
      </ConfirmDialog>
    </>
  )
}
