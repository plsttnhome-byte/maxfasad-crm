import { ChevronDown, Ellipsis, Package, Pencil, Plus, Receipt, XCircle } from 'lucide-react'
import { formatMarkupPercent } from '@/lib/calc/markup'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { StatusPill } from '@/components/shared/blocks'
import { Segmented } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { ListSkeleton } from '@/components/shared/page'
import { CancelledBlock } from '@/components/shared/paged-history'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type CostEntry, type CostRow, toCostEntries, toCostRows } from '@/lib/calc/costs'
import { formatCount, formatDate, formatMoneyExact, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { cn } from '@/lib/utils'
import { useObjectExpenses } from '../expenses/api'
import { ExpenseFormSheet } from '../expenses/expense-form'
import { ExpenseSheet } from '../expenses/expenses-section'
import { useDictionary } from '../settings/api'
import { useObjectUsages, usageToRow } from '../stock/api'
import { StockRecordSheet } from '../stock/record-sheet'
import { UsageFormSheet } from '../stock/usage-form'
import type { ObjectRow, ObjectSummary } from './api'

type Filter = 'all' | 'materials' | 'other'
const FILTERS: Filter[] = ['all', 'materials', 'other']

/** Хто відкритий: картка запису або одразу «Змінити» / «Скасувати» з меню рядка. */
type Opened = { kind: CostEntry['kind']; id: string; start?: 'edit' | 'cancel' }

/**
 * Вкладка «Витрати» об'єкта: матеріали зі складу й інші витрати одним хронологічним списком.
 * Записи змінюються й скасовуються наявними формами та функціями — нової логіки немає.
 */
export function CostsTab({ o, summary }: { o: ObjectRow; summary: ObjectSummary | undefined }) {
  const usages = useObjectUsages(o.id)
  const expenses = useObjectExpenses(o.id)
  const categories = useDictionary('expense_categories')
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState<'material' | 'expense' | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)

  // старе посилання ?tab=materials відкриває «Витрати» з фільтром «Матеріали»
  const f = params.get('f') ?? (params.get('tab') === 'materials' ? 'materials' : null)
  const filter: Filter = FILTERS.includes(f as Filter) ? (f as Filter) : 'all'
  const setFilter = (next: Filter) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p)
        if (n.get('tab') === 'materials') n.set('tab', 'expenses')
        if (next === 'all') n.delete('f')
        else n.set('f', next)
        return n
      },
      { replace: true },
    )

  const byId = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c])),
    [categories.data],
  )
  const entries = useMemo(
    () => toCostEntries(usages.data ?? [], expenses.data ?? [], (id) => byId.get(id)?.name),
    [usages.data, expenses.data, byId],
  )

  const archived = Boolean(o.archived_at)
  const completed = Boolean(o.completed_at)
  const locked = archived || completed
  const cost = toKopecks(summary?.cost_total ?? 0)
  const otherTotal = toKopecks(summary?.expenses_total ?? 0)
  const materialsTotal = cost - otherTotal

  const active = entries.filter((e) => !e.cancelled)
  // лічильники — за видимими рядками: записи одного товару в групі = 1
  const count = {
    all: toCostRows(active).length,
    materials: toCostRows(active.filter((e) => e.kind === 'material')).length,
    other: active.filter((e) => e.kind === 'expense').length,
  }
  const inFilter = (e: CostEntry) =>
    filter === 'all' || (filter === 'materials' ? e.kind === 'material' : e.kind === 'expense')
  // активний список (з групуванням) і окремо — скасовані операції за тим самим фільтром
  const rows = toCostRows(active.filter(inFilter))
  const cancelled = entries.filter((e) => e.cancelled && inFilter(e))
  // групи розгортаються лише вручну; групування — тільки відображення, записи в базі окремі
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const usage = opened?.kind === 'material' ? usages.data?.find((u) => u.id === opened.id) : null
  const expense = opened?.kind === 'expense' ? expenses.data?.find((e) => e.id === opened.id) : null
  const pending = usages.isPending || expenses.isPending

  return (
    <div className="grid gap-3">
      <section aria-label="Підсумок витрат" className="grid gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-sm font-semibold text-muted-foreground">Собівартість</span>
          <Money value={cost} size="lg" />
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="grid gap-0.5">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span className="bg-layer-materials size-2.5 shrink-0 rounded-[3px]" />
              Матеріали
            </dt>
            <dd>
              <Money value={materialsTotal} size="sm" />
            </dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2.5 shrink-0 rounded-[3px] bg-layer-expenses" />
              Інші витрати
            </dt>
            <dd>
              <Money value={otherTotal} size="sm" />
            </dd>
          </div>
        </dl>
        <div className="grid grid-cols-2 gap-2">
          {/* кольори — як у рядках списку: матеріал зі складу (вохра), інша витрата (сірий шар) */}
          <Button
            variant="outline"
            className="border-ochre/40 bg-ochre-soft text-ochre-ink hover:bg-ochre-soft/70"
            onClick={() => setAdding('material')}
            disabled={locked}
          >
            <Plus /> Матеріал
          </Button>
          <Button
            variant="outline"
            className="border-layer-expenses bg-secondary hover:bg-muted"
            onClick={() => setAdding('expense')}
            disabled={locked}
          >
            <Plus /> Витрата
          </Button>
        </div>
        {locked && (
          <p className="text-xs text-muted-foreground">
            {completed
              ? "Об'єкт завершено: нових записів немає. Можна змінити суму витрати чи кількість матеріалу або скасувати — різниця піде у виправлення поточного місяця."
              : "Об'єкт в архіві: нових записів немає."}
          </p>
        )}
      </section>

      <Segmented
        label="Які витрати показати"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'Усі', count: count.all },
          { value: 'materials', label: 'Матеріали', count: count.materials },
          { value: 'other', label: 'Інші витрати', count: count.other },
        ]}
      />

      {pending ? (
        <ListSkeleton rows={3} />
      ) : rows.length > 0 ? (
        <ul
          aria-label="Витрати об'єкта"
          className="min-w-0 divide-y overflow-hidden rounded-xl border bg-card"
        >
          {rows.map((r) =>
            r.type === 'entry' ? (
              <CostRow
                key={`${r.entry.kind}:${r.entry.id}`}
                entry={r.entry}
                onOpen={(start) => setOpened({ kind: r.entry.kind, id: r.entry.id, start })}
              />
            ) : (
              <CostGroupRow
                key={r.key}
                group={r}
                expanded={expanded.has(r.key)}
                onToggle={() => toggle(r.key)}
                onOpen={(e, start) => setOpened({ kind: e.kind, id: e.id, start })}
              />
            ),
          )}
        </ul>
      ) : (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          {filter === 'materials'
            ? 'Матеріалів ще не записано. Записуйте фактичну кількість — кожне використання окремим записом.'
            : filter === 'other'
              ? 'Інших витрат ще немає: робота, транспорт, вивіз сміття тощо.'
              : 'Витрат ще немає.'}
        </p>
      )}

      {!pending && (
        // Скасовані — окремо від активного списку: кожна операція окремим рядком, без груп і
        // без впливу на підсумки. Натискання на рядок відкриває картку запису з причиною.
        <CancelledBlock rows={cancelled} resetKey={filter}>
          {(list) => (
            <ul aria-label="Скасовані записи" className="divide-y">
              {list.map((e) => (
                <CostRow
                  key={`${e.kind}:${e.id}`}
                  entry={e}
                  onOpen={(start) => setOpened({ kind: e.kind, id: e.id, start })}
                />
              ))}
            </ul>
          )}
        </CancelledBlock>
      )}

      <UsageFormSheet
        open={adding === 'material'}
        onOpenChange={(v) => !v && setAdding(null)}
        objectId={o.id}
      />
      <ExpenseFormSheet
        open={adding === 'expense'}
        onOpenChange={(v) => !v && setAdding(null)}
        objectId={o.id}
      />
      <StockRecordSheet
        record={usage ? usageToRow(usage, o.address) : null}
        start={opened?.start}
        onClose={() => setOpened(null)}
      />
      <ExpenseSheet
        expense={expense ?? null}
        categories={byId}
        start={opened?.start}
        onClose={() => setOpened(null)}
      />
    </div>
  )
}

const RECORD_FORMS = { one: 'запис', few: 'записи', many: 'записів' }

/** «04.12–05.12.2026» або одна дата. */
function dateRange(from: string, to: string): string {
  if (from === to) return formatDate(from)
  const a = formatDate(from)
  return `${from.slice(0, 4) === to.slice(0, 4) ? a.slice(0, 5) : a}–${formatDate(to)}`
}

/**
 * Згорнута група записів одного товару: назва, разом кількість і собівартість, скільки записів.
 * Натискання розгортає окремі записи — кожен зі своєю карткою й меню «Змінити / Скасувати».
 */
function CostGroupRow({
  group: g,
  expanded,
  onToggle,
  onOpen,
}: {
  group: Extract<CostRow, { type: 'group' }>
  expanded: boolean
  onToggle: () => void
  onOpen: (entry: CostEntry, start?: 'edit' | 'cancel') => void
}) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex min-h-14 w-full min-w-0 items-center gap-3 py-2 pr-3 pl-4 text-left transition-colors hover:bg-muted/60"
      >
        <span
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-ochre-soft text-ochre-ink"
          aria-hidden
        >
          <Package className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[15px] font-semibold break-words">{g.label}</span>
          <span className="block text-[13px] text-pretty text-muted-foreground">
            <span className="sr-only">Матеріал зі складу: </span>
            {[
              `${formatQty(g.qty)} ${g.unit}`.trim(),
              formatCount(g.entries.length, RECORD_FORMS),
              dateRange(g.from, g.to),
            ]
              // перенос — лише між частинами, не всередині «3 записи»
              .map((part) => part.replaceAll(' ', ' '))
              .join(' · ')}
          </span>
        </span>
        <Money value={g.amount} size="sm" className="shrink-0" />
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-180',
          )}
        />
      </button>
      {expanded && (
        <ul aria-label={`Записи: ${g.label}`} className="divide-y border-t bg-muted/30">
          {g.entries.map((e) => (
            <CostRow key={e.id} entry={e} nested onOpen={(start) => onOpen(e, start)} />
          ))}
        </ul>
      )}
    </li>
  )
}

function CostRow({
  entry: e,
  onOpen,
  nested = false,
}: {
  entry: CostEntry
  onOpen: (start?: 'edit' | 'cancel') => void
  /** Запис усередині групи товару: дата й кількість замість назви, з відступом. */
  nested?: boolean
}) {
  const material = e.kind === 'material'
  const Icon = material ? Package : Receipt
  // свій відсоток націнки кожного запису матеріалу (собівартість справа — без націнки)
  // спосіб ціни для клієнта кожного запису матеріалу (собівартість справа — без націнки)
  const markup = !material
    ? ''
    : e.clientUnitPrice !== null
      ? `для клієнта ${formatMoneyExact(e.clientUnitPrice)}/${e.unit || 'од.'}`
      : e.markupPercent !== null
        ? `націнка ${formatMarkupPercent(e.markupPercent)}`
        : ''
  const subtitle = material
    ? [`${formatQty(e.qty ?? 0)} ${e.unit}`.trim(), formatDate(e.date), markup]
    : [e.detail, formatDate(e.date)]
  return (
    <li className="flex min-w-0 items-center">
      <button
        type="button"
        onClick={() => onOpen()}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-3 py-2 text-left transition-colors hover:bg-muted/60',
          nested ? 'min-h-11 pl-16' : 'min-h-14 pl-4',
        )}
      >
        {!nested && (
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-lg',
              material ? 'bg-ochre-soft text-ochre-ink' : 'bg-muted text-foreground',
            )}
            aria-hidden
          >
            <Icon className="size-[18px]" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          {nested ? (
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
              <span className={cn('font-semibold', e.cancelled && 'text-muted-foreground')}>
                {formatDate(e.date)}
              </span>
              <span className="text-muted-foreground">
                {`${formatQty(e.qty ?? 0)} ${e.unit}`.trim()}
              </span>
              {markup && <span className="text-muted-foreground">{markup}</span>}
              {e.cancelled && <StatusPill tone="muted">Скасовано</StatusPill>}
            </span>
          ) : (
            <>
              <span
                className={cn(
                  'line-clamp-2 text-[15px] font-semibold break-words',
                  e.cancelled && 'text-muted-foreground',
                )}
              >
                {e.label}
              </span>
              {/* позначка «Скасовано» — у другому рядку, щоб назва мала всю ширину */}
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground">
                {e.cancelled && <StatusPill tone="muted">Скасовано</StatusPill>}
                <span className={cn('min-w-0', !e.cancelled && 'truncate')}>
                  <span className="sr-only">
                    {material ? 'Матеріал зі складу' : 'Інша витрата'}:{' '}
                  </span>
                  {subtitle.filter(Boolean).join(' · ')}
                </span>
              </span>
            </>
          )}
        </span>
        <Money
          value={e.amount}
          size="sm"
          className={cn('shrink-0', e.cancelled && 'text-muted-foreground line-through')}
        />
      </button>
      {e.cancelled ? (
        <span className="w-3 shrink-0" />
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="mr-1 size-10 shrink-0"
              aria-label={`Дії: ${e.label}, ${formatDate(e.date)}`}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => onOpen('edit')}>
              <Pencil /> Змінити
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => onOpen('cancel')}>
              <XCircle /> Скасувати
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  )
}
