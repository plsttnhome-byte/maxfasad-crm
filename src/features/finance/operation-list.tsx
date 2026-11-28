import {
  ArrowRightLeft,
  BadgeCheck,
  HandCoins,
  PackageMinus,
  Receipt,
  ShoppingCart,
  Truck,
  type LucideIcon,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { StatusPill } from '@/components/shared/blocks'
import { DetailSheet } from '@/components/shared/detail-sheet'
import { Money } from '@/components/shared/money'
import { ListSkeleton } from '@/components/shared/page'
import type { Measure, Op, OpKind } from '@/lib/calc/finance'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ExpenseSheet } from '../expenses/expenses-section'
import { PaymentSheet } from '../payments/payments-section'
import { SaleSheet } from '../sales/sale-sheet'
import { useDictionary } from '../settings/api'
import { StockRecordSheet } from '../stock/record-sheet'
import { useOperationRecord, useUnitLookup } from './api'
import { opAmount, opDetails, opTitle, type UnitLookup } from './labels'

const ICON: Record<OpKind, LucideIcon> = {
  payment: HandCoins,
  sale: ShoppingCart,
  purchase: Truck,
  expense: Receipt,
  usage: PackageMinus,
  completion: BadgeCheck,
  correction: ArrowRightLeft,
}

/** Рядок операції: іконка, назва, дата й деталі, сума. */
export function OpRow({
  o,
  measure,
  units,
  onOpen,
}: {
  o: Op
  measure?: Measure
  units?: UnitLookup
  onOpen: () => void
}) {
  const Icon = ICON[o.kind]
  const details = opDetails(o, units)
  const a = opAmount(o, measure)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-14 w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/60"
    >
      <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-[15px] font-semibold break-words',
            o.cancelled && 'text-muted-foreground line-through',
          )}
        >
          {opTitle(o)}
        </span>
        <span className="block text-[13px] break-words text-muted-foreground">
          {formatDate(o.date)}
          {details ? ` · ${details}` : ''}
        </span>
        {o.cancelled && (
          <span className="mt-1 inline-block">
            <StatusPill tone="muted">Скасовано</StatusPill>
          </span>
        )}
      </span>
      <span className="grid shrink-0 justify-items-end">
        <Money
          value={a.value}
          sign={a.sign}
          tone={o.cancelled ? 'neutral' : a.tone}
          size="sm"
          className={o.cancelled ? 'text-muted-foreground line-through' : undefined}
        />
        {a.note && <span className="text-[11px] text-muted-foreground">{a.note}</span>}
      </span>
    </button>
  )
}

/** Список рядків + відкриття наявної картки операції («Змінити», «Скасувати», історія). */
export function OperationList({
  rows,
  measure,
  empty,
  isPending,
}: {
  rows: readonly Op[]
  measure?: Measure
  empty: string
  isPending?: boolean
}) {
  const [opened, setOpened] = useState<Op | null>(null)
  const navigate = useNavigate()
  const units = useUnitLookup()
  // Завершення й виправлення — не операції, а їхні наслідки: ведуть у картку об'єкта
  const open = (o: Op) =>
    o.kind === 'completion' || o.kind === 'correction'
      ? void navigate(`/objects/${o.objectId ?? ''}`)
      : setOpened(o)
  if (isPending) {
    return (
      <div className="p-4">
        <ListSkeleton rows={3} />
      </div>
    )
  }
  return (
    <>
      {rows.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="divide-y">
          {rows.map((o) => (
            <OpRow
              key={`${o.kind}:${o.id}`}
              o={o}
              measure={measure}
              units={units}
              onOpen={() => open(o)}
            />
          ))}
        </div>
      )}
      <OperationSheet op={opened} onClose={() => setOpened(null)} />
    </>
  )
}

/** Відкрити операцію в її наявній картці (оплата, витрата, закупівля / використання, продаж). */
export function OperationSheet({ op, onClose }: { op: Op | null; onClose: () => void }) {
  const record = useOperationRecord(op)
  const categories = useDictionary('expense_categories')
  const categoryMap = useMemo(
    () => new Map((categories.data ?? []).map((c) => [c.id, c])),
    [categories.data],
  )

  const r = op ? record.data : null
  return (
    <>
      <PaymentSheet payment={r?.kind === 'payment' ? r.payment : null} onClose={onClose} />
      <ExpenseSheet
        expense={r?.kind === 'expense' ? r.expense : null}
        categories={categoryMap}
        onClose={onClose}
      />
      <StockRecordSheet record={r?.kind === 'stock' ? r.row : null} onClose={onClose} />
      <SaleSheet saleId={r?.kind === 'sale' ? r.saleId : null} onClose={onClose} />
    </>
  )
}

export type FinanceDetail = {
  title: string
  description?: string
  rows: Op[]
  total: number
  measure: Measure
  /** Знак підсумку: прибуток — зі знаком і кольором. */
  signed?: boolean
}

/** Універсальна панель деталей фінансів: підсумок = сума рядків під ним. */
export function FinanceDetailSheet({
  detail,
  onClose,
}: {
  detail: FinanceDetail | null
  onClose: () => void
}) {
  return (
    <DetailSheet
      open={Boolean(detail)}
      onOpenChange={(o) => !o && onClose()}
      title={detail?.title ?? ''}
      description={detail?.description}
      total={
        detail && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 pt-1">
            <span className="text-[13px] text-muted-foreground">
              Разом · {detail.rows.length} рядк.
            </span>
            <Money
              value={detail.total}
              size="lg"
              sign={detail.signed ? 'always' : 'auto'}
              tone={detail.signed ? 'auto' : 'neutral'}
            />
          </div>
        )
      }
    >
      {detail && (
        <OperationList rows={detail.rows} measure={detail.measure} empty="Операцій немає." />
      )}
    </DetailSheet>
  )
}
