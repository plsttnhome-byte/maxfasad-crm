import { Lock, Pencil, Plus, Receipt, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ListRow, Section, StatusPill } from '@/components/shared/blocks'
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
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useIsDesktop } from '@/lib/use-media-query'
import { useObjectSummaries } from '../objects/api'
import { type DictRow, useDictionary } from '../settings/api'
import {
  type Expense,
  expenseCategoryLabel,
  groupByCategory,
  useCancelExpense,
  useExpenseHistory,
  useGeneralExpenses,
  useObjectExpenses,
} from './api'
import { ExpenseFormSheet, GENERAL_EXPENSE } from './expense-form'

const sumK = (list: readonly Expense[]) =>
  list.filter((e) => !e.cancelled_at).reduce((s, e) => s + toKopecks(e.amount), 0)

/** Вкладка «Витрати» об'єкта: 🔒 матеріали зі складу + витрати за категоріями. */
export function ObjectExpensesSection({
  objectId,
  disabled,
}: {
  objectId: string
  /** Архівний / завершений об'єкт: нових витрат немає. */
  disabled?: boolean
}) {
  const expenses = useObjectExpenses(objectId)
  const summaries = useObjectSummaries()
  const summary = summaries.data?.find((s) => s.id === objectId)
  const [adding, setAdding] = useState(false)
  const materials = toKopecks(summary?.cost_total ?? 0) - toKopecks(summary?.expenses_total ?? 0)

  return (
    <div className="grid gap-4">
      <Section
        title="Витрати об'єкта"
        trailing={
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)} disabled={disabled}>
            <Plus /> Витрата
          </Button>
        }
      >
        <dl className="grid gap-2 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <Lock className="size-3.5" /> Матеріали зі складу
            </dt>
            <dd>
              <Money value={materials} size="sm" />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Інші витрати</dt>
            <dd>
              <Money value={sumK(expenses.data ?? [])} size="sm" />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 border-t pt-2 font-semibold">
            <dt>Собівартість</dt>
            <dd>
              <Money value={toKopecks(summary?.cost_total ?? 0)} />
            </dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          Матеріали записуються у вкладці «Матеріали» або через [+] «Використано на об'єкті».
        </p>
      </Section>

      <ExpensesByCategory
        query={expenses}
        empty="Витрат ще немає."
        onAdd={disabled ? undefined : () => setAdding(true)}
      />
      <ExpenseFormSheet open={adding} onOpenChange={setAdding} objectId={objectId} />
    </div>
  )
}

/** Загальні витрати бізнесу (без об'єкта). */
export function GeneralExpensesSection() {
  const expenses = useGeneralExpenses()
  const [adding, setAdding] = useState(false)
  return (
    <>
      <ExpensesByCategory
        query={expenses}
        title="Загальні витрати"
        empty="Загальних витрат ще немає. Це витрати без об'єкта: реклама, оренда складу, сайт тощо."
        onAdd={() => setAdding(true)}
      />
      <ExpenseFormSheet open={adding} onOpenChange={setAdding} objectId={GENERAL_EXPENSE} />
    </>
  )
}

/** Список витрат, згрупований за категоріями; скасовані — за перемикачем. */
function ExpensesByCategory({
  query,
  title,
  empty,
  onAdd,
}: {
  query: { data?: Expense[]; isPending: boolean }
  title?: string
  empty: string
  onAdd?: () => void
}) {
  const categories = useDictionary('expense_categories')
  const [showCancelled, setShowCancelled] = useState(false)
  const [opened, setOpened] = useState<Expense | null>(null)

  const all = useMemo(() => query.data ?? [], [query.data])
  const byId = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c])),
    [categories.data],
  )
  const order = useMemo(() => (categories.data ?? []).map((c) => c.id), [categories.data])
  const cancelledCount = all.filter((e) => e.cancelled_at).length
  const visible = showCancelled ? all : all.filter((e) => !e.cancelled_at)
  const groups = groupByCategory(visible, order)

  return (
    <>
      {title && (
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          {onAdd && (
            <Button variant="ghost" size="sm" onClick={onAdd}>
              <Plus /> Витрата
            </Button>
          )}
        </div>
      )}
      {query.isPending ? (
        <ListSkeleton rows={2} />
      ) : groups.length === 0 ? (
        <Section>
          <p className="text-sm text-muted-foreground">{empty}</p>
          {onAdd && !title && (
            <Button variant="outline" className="mt-3 w-fit" onClick={onAdd}>
              <Plus /> Додати витрату
            </Button>
          )}
        </Section>
      ) : (
        groups.map(({ key, categoryId, oneTimeName, items }) => (
          <Section
            key={key}
            title={
              categoryId === null
                ? `${oneTimeName} · разова`
                : (byId.get(categoryId)?.name ?? 'Категорія')
            }
            trailing={<Money value={sumK(items)} size="sm" />}
            flush
          >
            <div className="divide-y">
              {items.map((e) => (
                <ExpenseRow key={e.id} expense={e} onOpen={() => setOpened(e)} />
              ))}
            </div>
          </Section>
        ))
      )}
      {cancelledCount > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={() => setShowCancelled((v) => !v)}
        >
          {showCancelled ? 'Сховати скасовані' : `Показати скасовані (${cancelledCount})`}
        </Button>
      )}
      <ExpenseSheet expense={opened} categories={byId} onClose={() => setOpened(null)} />
    </>
  )
}

function ExpenseRow({ expense: e, onOpen }: { expense: Expense; onOpen: () => void }) {
  return (
    <ListRow
      icon={Receipt}
      onClick={onOpen}
      title={
        <span className="flex flex-wrap items-center gap-x-2">
          {e.title || formatDate(e.date)}
          {e.cancelled_at && <StatusPill tone="muted">Скасовано</StatusPill>}
        </span>
      }
      subtitle={[e.title ? formatDate(e.date) : '', e.comment].filter(Boolean).join(' · ')}
      trailing={
        <Money
          value={-toKopecks(e.amount)}
          sign="always"
          className={e.cancelled_at ? 'text-muted-foreground line-through' : undefined}
        />
      }
    />
  )
}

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
function ExpenseSheet({
  expense,
  categories,
  onClose,
}: {
  expense: Expense | null
  categories: Map<string, DictRow>
  onClose: () => void
}) {
  const desktop = useIsDesktop()
  const history = useExpenseHistory(expense?.id)
  const summaries = useObjectSummaries()
  const cancel = useCancelExpense()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')

  const e = expense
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
      <Sheet open={Boolean(e) && !editing} onOpenChange={(o) => !o && onClose()}>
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
        open={editing}
        onOpenChange={(o) => {
          setEditing(o)
          if (!o) onClose()
        }}
        expense={e}
      />

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={e ? `Скасувати витрату ${formatMoney(toKopecks(e.amount))}?` : 'Скасувати витрату?'}
        consequence={
          e?.object_id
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
