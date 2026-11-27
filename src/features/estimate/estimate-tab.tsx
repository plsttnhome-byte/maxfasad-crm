import {
  BadgeCheck,
  ChevronDown,
  ClipboardCopy,
  FileText,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Kpi, Section, StatusPill } from '@/components/shared/blocks'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { FormSheet } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { EmptyState, ListSkeleton } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { kyivDateOf, toMicros } from '@/lib/calc/corrections'
import {
  type Deviation,
  type EstimateSection,
  deviationOf,
  planFactTotals,
} from '@/lib/calc/estimate'
import { formatPercent, marginPercent } from '@/lib/calc/layers'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMoney, formatPrice, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { cn } from '@/lib/utils'
import { expenseCategoryLabel } from '../expenses/api'
import type { ObjectRow } from '../objects/api'
import { useObjectSummaries } from '../objects/api'
import { useDictionary } from '../settings/api'
import { useItems } from '../stock/api'
import {
  type EstimateLine,
  nextSort,
  useApproveEstimate,
  useCopyEstimate,
  useEstimateLines,
  usePlanVsFact,
  useRefreshMaterialPrices,
  useTakeEstimateAsPrice,
} from './api'
import { EstimatePrint } from './estimate-print'
import { EstimateLineSheet } from './line-form'

type Editing = { section: EstimateSection; line: EstimateLine | null } | null

/** Вкладка «Кошторис»: для клієнта · план витрат · план / факт. */
export function EstimateTab({ o, clientName }: { o: ObjectRow; clientName: string }) {
  const lines = useEstimateLines(o.id)
  const [editing, setEditing] = useState<Editing>(null)
  const [copying, setCopying] = useState(false)

  const completed = Boolean(o.completed_at)
  const archived = Boolean(o.archived_at)
  const locked = completed || archived

  const all = useMemo(() => lines.data ?? [], [lines.data])
  const bySection = (s: EstimateSection) => all.filter((l) => l.section === s)
  const editingLines = editing ? bySection(editing.section) : []

  if (lines.isPending) return <ListSkeleton rows={3} />

  return (
    <div className="grid gap-4">
      {locked && (
        <p className="flex gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
          <Lock className="size-4 shrink-0" />
          <span>
            {completed
              ? "Об'єкт завершено: кошторис лише для перегляду."
              : "Об'єкт в архіві: кошторис лише для перегляду. Поверніть об'єкт з архіву, щоб змінити."}
          </span>
        </p>
      )}

      {all.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="Кошторису ще немає"
          action={
            locked ? undefined : (
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => setEditing({ section: 'client', line: null })}>
                  <Plus /> Рядок для клієнта
                </Button>
                <Button variant="outline" onClick={() => setCopying(true)}>
                  <ClipboardCopy /> Копіювати з іншого об'єкта
                </Button>
              </div>
            )
          }
        >
          {locked
            ? "Для цього об'єкта кошторис не складали."
            : "Рядки для клієнта (друк / PDF) і необов'язковий план витрат."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 md:items-start">
          <div className="grid gap-4">
            <ClientPart
              o={o}
              lines={bySection('client')}
              locked={locked}
              clientName={clientName}
              onAdd={() => setEditing({ section: 'client', line: null })}
              onOpen={(line) => setEditing({ section: 'client', line })}
            />
            <PlanPart
              materials={bySection('material')}
              expenses={bySection('expense')}
              locked={locked}
              onAdd={(section) => setEditing({ section, line: null })}
              onOpen={(line) => setEditing({ section: line.section as EstimateSection, line })}
            />
          </div>
          <PlanFactPart o={o} />
        </div>
      )}

      {editing && (
        <EstimateLineSheet
          open
          onOpenChange={(open) => !open && setEditing(null)}
          objectId={o.id}
          section={editing.section}
          line={editing.line}
          sectionLines={editingLines}
          sort={nextSort(all, editing.section)}
        />
      )}
      <CopyEstimateSheet open={copying} onOpenChange={setCopying} objectId={o.id} />
    </div>
  )
}

/** Рядок списку кошторису: назва, «кількість × ціна», сума; натиск — змінити. */
function LineRow({
  title,
  subtitle,
  amount,
  onClick,
}: {
  title: string
  subtitle: string
  amount: number
  onClick?: () => void
}) {
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold break-words">{title}</span>
        <span className="block text-[13px] break-words text-muted-foreground">{subtitle}</span>
      </span>
      <Money value={amount} size="sm" className="shrink-0" />
    </>
  )
  const base = 'flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left'
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(base, 'transition-colors hover:bg-muted/60')}
    >
      {inner}
    </button>
  ) : (
    <div className={base}>{inner}</div>
  )
}

function ClientPart({
  o,
  lines,
  locked,
  clientName,
  onAdd,
  onOpen,
}: {
  o: ObjectRow
  lines: EstimateLine[]
  locked: boolean
  clientName: string
  onAdd: () => void
  onOpen: (line: EstimateLine) => void
}) {
  const approve = useApproveEstimate()
  const takePrice = useTakeEstimateAsPrice()
  const total = lines.reduce((s, l) => s + toKopecks(l.amount), 0)
  const price = o.price === null ? null : toKopecks(o.price)
  const approved = o.estimate_approved_at
  const changedAfter =
    approved !== null &&
    o.estimate_changed_at !== null &&
    toMicros(o.estimate_changed_at) > toMicros(approved)

  const doApprove = () =>
    approve.mutate(o.id, {
      onSuccess: () => toast.success('Кошторис погоджено з клієнтом'),
      onError: (e) => toast.error(errorMessage(e)),
    })
  const doTakePrice = () =>
    takePrice.mutate(
      { objectId: o.id, totalK: total },
      {
        onSuccess: () => toast.success(`Вартість робіт: ${formatMoney(total)}`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    )

  return (
    <Section title="Для клієнта" trailing={<Money value={total} size="sm" />} flush>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
        {approved === null ? (
          <StatusPill>Не погоджено</StatusPill>
        ) : changedAfter ? (
          <StatusPill tone="warning">
            <TriangleAlert className="mr-1 size-3.5" /> Змінено після погодження
          </StatusPill>
        ) : (
          <StatusPill tone="positive">
            <BadgeCheck className="mr-1 size-3.5" /> Погоджено {formatDate(kyivDateOf(approved))}
          </StatusPill>
        )}
        {approved !== null && changedAfter && (
          <span className="text-xs text-muted-foreground">
            погоджено {formatDate(kyivDateOf(approved))}
          </span>
        )}
      </div>

      {lines.length === 0 ? (
        <p className="px-4 pb-3 text-sm text-muted-foreground">Рядків для клієнта ще немає.</p>
      ) : (
        <div className="divide-y border-t">
          {lines.map((l) => (
            <LineRow
              key={l.id}
              title={l.name}
              subtitle={`${formatQty(l.qty)} ${l.unit} × ${formatMoney(toKopecks(l.price))}`}
              amount={toKopecks(l.amount)}
              onClick={locked ? undefined : () => onOpen(l)}
            />
          ))}
        </div>
      )}

      <div className="grid gap-2 border-t p-4">
        {!locked && lines.length > 0 && (
          <div className="grid gap-2 rounded-xl bg-muted/70 p-3.5 text-[13px]">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span>Вартість робіт зараз</span>
              {price === null ? (
                <span className="font-semibold">не вказана</span>
              ) : (
                <Money value={price} size="sm" />
              )}
            </div>
            {price === total ? (
              <span className="text-muted-foreground">Дорівнює сумі кошторису.</span>
            ) : (
              <Button
                variant="outline"
                className="h-auto min-h-10 py-2 whitespace-normal"
                disabled={takePrice.isPending}
                onClick={doTakePrice}
              >
                Встановити вартість робіт {formatMoney(total)}
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!locked && (
            <Button variant="outline" onClick={onAdd}>
              <Plus /> Рядок
            </Button>
          )}
          {lines.length > 0 && (
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Друк / PDF
            </Button>
          )}
          {!locked && lines.length > 0 && (approved === null || changedAfter) && (
            <Button disabled={approve.isPending} onClick={doApprove}>
              <BadgeCheck /> {approved === null ? 'Погоджено з клієнтом' : 'Погодити повторно'}
            </Button>
          )}
        </div>
      </div>
      {lines.length > 0 && (
        <EstimatePrint
          lines={lines}
          address={o.address}
          clientName={clientName}
          approvedAt={changedAfter ? null : approved}
        />
      )}
    </Section>
  )
}

function PlanPart({
  materials,
  expenses,
  locked,
  onAdd,
  onOpen,
}: {
  materials: EstimateLine[]
  expenses: EstimateLine[]
  locked: boolean
  onAdd: (section: EstimateSection) => void
  onOpen: (line: EstimateLine) => void
}) {
  const [open, setOpen] = useState(false)
  const items = useItems()
  const categories = useDictionary('expense_categories')
  const refresh = useRefreshMaterialPrices()
  const itemById = new Map((items.data ?? []).map((i) => [i.id, i]))
  const catById = new Map((categories.data ?? []).map((c) => [c.id, c]))
  const total = [...materials, ...expenses].reduce((s, l) => s + toKopecks(l.amount), 0)

  // «Оновити ціни зі складу»: рядки, де ціна відрізняється від поточної собівартості
  const stale = materials.flatMap((l) => {
    const avg = l.item_id ? itemById.get(l.item_id)?.avg_cost : null
    return avg !== null && avg !== undefined && Number(avg) !== Number(l.price)
      ? [{ id: l.id, price: avg }]
      : []
  })
  const doRefresh = () =>
    refresh.mutate(stale, {
      onSuccess: (n) => toast.success(`Оновлено цін: ${n}`),
      onError: (e) => toast.error(errorMessage(e)),
    })

  return (
    <Section flush>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-muted-foreground">План витрат</span>
          <span className="block text-xs text-muted-foreground">
            необов'язково · {materials.length + expenses.length} рядк.
          </span>
        </span>
        <Money value={total} size="sm" />
        <ChevronDown
          className={cn(
            'size-[18px] text-muted-foreground transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && (
        <div className="border-t">
          <p className="px-4 pt-3 pb-1 text-[13px] font-semibold text-muted-foreground">
            Матеріали зі складу
          </p>
          {materials.length === 0 ? (
            <p className="px-4 pb-2 text-sm text-muted-foreground">Немає.</p>
          ) : (
            <div className="divide-y">
              {materials.map((l) => {
                const item = l.item_id ? itemById.get(l.item_id) : undefined
                return (
                  <LineRow
                    key={l.id}
                    title={item?.name ?? 'Товар'}
                    subtitle={`${formatQty(l.qty)} ${item?.unit?.name ?? ''} × ${formatPrice(l.price)}`}
                    amount={toKopecks(l.amount)}
                    onClick={locked ? undefined : () => onOpen(l)}
                  />
                )
              })}
            </div>
          )}
          <p className="px-4 pt-3 pb-1 text-[13px] font-semibold text-muted-foreground">
            Інші витрати
          </p>
          {expenses.length === 0 ? (
            <p className="px-4 pb-2 text-sm text-muted-foreground">Немає.</p>
          ) : (
            <div className="divide-y">
              {expenses.map((l) => (
                <LineRow
                  key={l.id}
                  title={expenseCategoryLabel(
                    { category_id: l.category_id, category_name: l.name },
                    catById,
                  )}
                  subtitle={l.category_id ? 'категорія' : 'разова назва'}
                  amount={toKopecks(l.amount)}
                  onClick={locked ? undefined : () => onOpen(l)}
                />
              ))}
            </div>
          )}
          {!locked && (
            <div className="flex flex-wrap gap-2 border-t p-4">
              <Button variant="outline" onClick={() => onAdd('material')}>
                <Plus /> Матеріал
              </Button>
              <Button variant="outline" onClick={() => onAdd('expense')}>
                <Plus /> Витрата
              </Button>
              {stale.length > 0 && (
                <Button variant="outline" disabled={refresh.isPending} onClick={doRefresh}>
                  <RefreshCw /> Оновити ціни зі складу ({stale.length})
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </Section>
  )
}

/** Відхилення: перевитрата / економія / не було в плані / ще немає факту. */
function DeviationNote({ d }: { d: Deviation }) {
  switch (d.state) {
    case 'over':
      return (
        <span className="text-negative">
          перевитрата <Money value={d.amount} size="sm" className="font-semibold" />
        </span>
      )
    case 'saving':
      return (
        <span className="text-positive">
          економія <Money value={d.amount} size="sm" className="font-semibold" />
        </span>
      )
    case 'unplanned':
      return <StatusPill tone="warning">не було в плані</StatusPill>
    case 'no-fact':
      return <span className="text-muted-foreground">ще немає факту</span>
    default:
      return <span className="text-muted-foreground">як у плані</span>
  }
}

function PlanFactPart({ o }: { o: ObjectRow }) {
  const planFact = usePlanVsFact(o.id)
  const items = useItems()
  const categories = useDictionary('expense_categories')
  const completed = Boolean(o.completed_at)
  const itemById = new Map((items.data ?? []).map((i) => [i.id, i]))
  const catById = new Map((categories.data ?? []).map((c) => [c.id, c]))

  const rows = (planFact.data ?? []).map((r) => {
    const planK = r.plan_amount === null ? null : toKopecks(r.plan_amount)
    const factK = r.fact_amount === null ? null : toKopecks(r.fact_amount)
    const item = r.item_id ? itemById.get(r.item_id) : undefined
    const unit = item?.unit?.name ?? ''
    const title =
      r.kind === 'material'
        ? (item?.name ?? 'Товар')
        : expenseCategoryLabel(
            { category_id: r.category_id, category_name: r.one_time_name ?? '' },
            catById,
          )
    const qty =
      r.kind === 'material'
        ? `план ${r.plan_qty === null ? '—' : `${formatQty(r.plan_qty)} ${unit}`} · факт ${
            r.fact_qty === null ? '—' : `${formatQty(r.fact_qty)} ${unit}`
          }`
        : null
    return { key: `${r.kind}:${r.key}`, kind: r.kind, title, qty, planK, factK }
  })
  const materials = rows
    .filter((r) => r.kind === 'material')
    .sort((a, b) => a.title.localeCompare(b.title, 'uk'))
  const expenses = rows
    .filter((r) => r.kind === 'expense')
    .sort((a, b) => a.title.localeCompare(b.title, 'uk'))
  const priceK = o.price === null ? null : toKopecks(o.price)
  const totals = planFactTotals(rows, priceK)
  const finalK = o.final_profit === null ? null : toKopecks(o.final_profit)

  if (planFact.isPending) return <ListSkeleton rows={2} />

  const group = (title: string, list: typeof rows) =>
    list.length > 0 && (
      <>
        <p className="px-4 pt-3 pb-1 text-[13px] font-semibold text-muted-foreground">{title}</p>
        <ul className="divide-y">
          {list.map((r) => (
            <li key={r.key} className="grid min-w-0 gap-0.5 px-4 py-2.5 text-sm">
              <span className="font-semibold break-words">{r.title}</span>
              {r.qty && <span className="text-[13px] text-muted-foreground">{r.qty}</span>}
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
                <span className="text-muted-foreground">
                  план {r.planK === null ? '—' : formatMoney(r.planK)} · факт{' '}
                  {r.factK === null ? '—' : formatMoney(r.factK)}
                </span>
                <span className="ml-auto">
                  <DeviationNote d={deviationOf(r.planK, r.factK, completed)} />
                </span>
              </span>
            </li>
          ))}
        </ul>
      </>
    )

  return (
    <Section title="План / факт" flush>
      {rows.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">
          Немає ні плану витрат, ні фактичних матеріалів і витрат.
        </p>
      ) : (
        <>
          {group('Матеріали', materials)}
          {group('Інші витрати', expenses)}
          <div className="grid gap-3 border-t p-4">
            <div className="grid grid-cols-2 gap-3">
              <Kpi
                label="Собівартість за планом"
                value={<Money value={totals.planCost} size="md" />}
              />
              <Kpi
                label="Фактична собівартість"
                value={<Money value={totals.factCost} size="md" />}
              />
              {totals.planProfit !== null && totals.factProfit !== null && (
                <>
                  <Kpi
                    label="Прибуток за планом"
                    value={<Money value={totals.planProfit} size="md" tone="auto" />}
                    hint={`маржа ${formatPercent(marginPercent(totals.planProfit, priceK))}`}
                  />
                  <Kpi
                    label={completed ? 'Прибуток за фактом зараз' : 'Очікуваний прибуток'}
                    value={<Money value={totals.factProfit} size="md" tone="auto" />}
                    hint={`маржа ${formatPercent(marginPercent(totals.factProfit, priceK))}`}
                  />
                </>
              )}
            </div>
            {priceK === null && (
              <p className="text-[13px] text-muted-foreground">
                Щоб побачити прибуток, вкажіть вартість робіт.
              </p>
            )}
            <DeviationTotal planK={totals.planCost} factK={totals.factCost} />
          </div>
          {completed && finalK !== null && totals.factProfit !== null && (
            <div className="grid gap-1 border-t bg-muted/40 p-4">
              <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-muted-foreground">
                <Lock className="size-3.5" /> Фінальний прибуток (зафіксовано)
              </span>
              <Money value={finalK} size="lg" tone="auto" />
              <span className="text-[13px] text-muted-foreground">
                Різниця з фактом зараз{' '}
                <Money
                  value={totals.factProfit - finalK}
                  size="sm"
                  sign="always"
                  tone="auto"
                  className="font-semibold"
                />{' '}
                — це виправлення після завершення. Фінальний прибуток не змінюється.
              </span>
            </div>
          )}
        </>
      )}
    </Section>
  )
}

function DeviationTotal({ planK, factK }: { planK: number; factK: number }) {
  if (planK === 0) return null
  const d = factK - planK
  return (
    <p className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-muted/70 px-3 py-2 text-sm">
      <span>Разом відхилення</span>
      {d === 0 ? (
        <span className="text-muted-foreground">як у плані</span>
      ) : d > 0 ? (
        <span className="text-negative">
          перевитрата <Money value={d} size="sm" />
        </span>
      ) : (
        <span className="text-positive">
          економія <Money value={-d} size="sm" />
        </span>
      )}
    </p>
  )
}

/** «Копіювати з іншого об'єкта»: лише в порожній кошторис, усі частини разом. */
function CopyEstimateSheet({
  open,
  onOpenChange,
  objectId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  objectId: string
}) {
  const objects = useObjectSummaries()
  const copy = useCopyEstimate()
  const [from, setFrom] = useState('')
  const choices = (objects.data ?? []).filter((x) => x.id !== objectId)

  const doCopy = () =>
    copy.mutate(
      { fromObjectId: from, toObjectId: objectId },
      {
        onSuccess: ({ copied, skipped }) => {
          if (skipped.length > 0) {
            toast.warning(`Скопійовано рядків: ${copied}. Пропущено: ${skipped.length}`, {
              description: skipped.join('; '),
              duration: 10000,
            })
          } else toast.success(`Скопійовано рядків: ${copied}`)
          setFrom('')
          onOpenChange(false)
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Копіювати кошторис"
      description="Усі частини: для клієнта і план витрат. Ціни матеріалів — з поточного складу."
      footer={
        <>
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button size="lg" disabled={!from || copy.isPending} onClick={doCopy}>
            Копіювати
          </Button>
        </>
      }
    >
      <FormField
        label="З якого об'єкта"
        htmlFor="estimate-copy-from"
        hint="Архівні товари й приховані категорії буде пропущено. Дата погодження не копіюється."
      >
        <NativeSelect
          id="estimate-copy-from"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        >
          <option value="" disabled>
            Виберіть об'єкт
          </option>
          {choices.map((x) => (
            <option key={x.id} value={x.id ?? ''}>
              {x.address} · {x.client_name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
    </FormSheet>
  )
}
