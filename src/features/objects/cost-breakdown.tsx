import { ChevronDown, Pencil } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { LayerBar } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { type CostGroup, groupCosts, toCostEntries } from '@/lib/calc/costs'
import { formatPercent, marginPercent } from '@/lib/calc/layers'
import { formatMoneyExact, formatQty } from '@/lib/format'
import { type MarkupRecord, recordClientAmount, recordMarkup } from '@/lib/calc/markup'
import { cn } from '@/lib/utils'
import { useObjectExpenses } from '../expenses/api'
import { useDictionary } from '../settings/api'
import { useObjectUsages } from '../stock/api'

/** Поточні (нескасовані) матеріали за товарами й інші витрати за категоріями. */
function useObjectCostGroups(objectId: string) {
  const usages = useObjectUsages(objectId)
  const expenses = useObjectExpenses(objectId)
  const categories = useDictionary('expense_categories')
  return useMemo(() => {
    const names = new Map((categories.data ?? []).map((c) => [c.id, c.name]))
    const entries = toCostEntries(usages.data ?? [], expenses.data ?? [], (id) => names.get(id))
    return {
      materials: groupCosts(entries, 'material'),
      other: groupCosts(entries, 'expense'),
      isPending: usages.isPending || expenses.isPending,
    }
  }, [usages.data, expenses.data, categories.data, usages.isPending, expenses.isPending])
}

/** Націнка на матеріали для показу (усе — копійки); `null` у ObjectMoneyList — старий розрахунок. */
/** Заробіток на матеріалах для показу (копійки): частина прибутку, не додається до нього. */
export type EarningsLines = {
  /** Σ (ціна для клієнта − закупівля). */
  amount: number
  /** Матеріали для клієнта (частина загальної суми). */
  materialsPrice: number
  /** Закупівля матеріалів, від якої рахували (після завершення — зафіксована). */
  materialsBase: number
  /** На роботу = загальна сума − матеріали для клієнта; `null` — сума не вказана. */
  workShare: number | null
  /** Розклад по кожному запису; немає — лише підсумки. */
  rows?: MarkupRow[]
}

/** Один запис матеріалу в розкладі заробітку. */
export type MarkupRow = { id: string; label: string; unit: string; record: MarkupRecord }

/**
 * «Фінанси об'єкта» одним блоком (погоджено 15.12.2026): сума для клієнта (смуга «Шари», оплати) →
 * витрати (закупівля матеріалів ▾, інші витрати ▾, усього витрат) → прибуток → «з них заробіток на
 * матеріалах ▾» (закупівля, ціна для клієнта, різниця, рядки з % чи ціною за од.) → прибуток від решти
 * робіт та послуг (прибуток − заробіток на матеріалах). Заробіток уже входить у прибуток, не додається.
 * Суми — з того, що передали; нічого не перераховує.
 */
export function ObjectMoneyList({
  objectId,
  price,
  materials,
  expenses,
  profit,
  profitLabel,
  paid,
  onEditPrice,
  profitStyle = 'row',
  profitNote,
  showLayerBar = false,
  earnings = null,
}: {
  objectId: string
  /** Загальна сума для клієнта; `null` — не вказана. */
  price: number | null
  materials: number
  expenses: number
  /** `null` — загальна сума не вказана. */
  profit: number | null
  profitLabel: string
  /** Показати «Отримано» і «Залишилось / Переплата» одразу під сумою (вікно завершення). */
  paid?: number
  onEditPrice?: () => void
  /**
   * Як показати прибуток після витрат: `headline` — головна велика цифра з маржею (картка об'єкта),
   * `row` — підсумковий рядок із маржею (вікно завершення).
   */
  profitStyle?: 'headline' | 'row'
  /** Дрібний підпис під великою цифрою (напр. «з урахуванням виправлень»). */
  profitNote?: ReactNode
  /** Смуга «Шари» під сумою для клієнта. */
  showLayerBar?: boolean
  /** Заробіток на матеріалах (рядок, що розгортається); `null` — не показувати. */
  earnings?: EarningsLines | null
}) {
  const groups = useObjectCostGroups(objectId)
  const left = price === null || paid === undefined ? null : price - paid
  const loss = profit !== null && profit < 0
  const shownProfitLabel = loss
    ? profitLabel.replace('прибуток', 'збиток').replace('Прибуток', 'Збиток')
    : profitLabel

  return (
    <div className="grid gap-1.5 text-sm">
      <Line
        label={
          <span className="flex items-center gap-1 font-medium">
            Сума для клієнта
            {onEditPrice && price !== null && (
              <Button
                variant="ghost"
                size="icon"
                className="-my-2 size-8 text-muted-foreground"
                aria-label="Змінити загальну суму для клієнта"
                onClick={onEditPrice}
              >
                <Pencil className="size-3.5" />
              </Button>
            )}
          </span>
        }
        value={
          price === null ? (
            onEditPrice ? (
              <Button variant="outline" size="sm" onClick={onEditPrice}>
                <Pencil /> Вказати
              </Button>
            ) : (
              <span className="text-muted-foreground">не вказано</span>
            )
          ) : (
            <Money value={price} size="sm" className="font-semibold" />
          )
        }
      />
      {showLayerBar && (
        <LayerBar price={price} materials={materials} expenses={expenses} className="mt-1 mb-2" />
      )}
      {paid !== undefined && (
        <>
          <Line
            label="Отримано оплат"
            value={<Money value={paid} size="sm" className="font-normal" />}
          />
          {left !== null && (
            <Line
              label={left < 0 ? 'Переплата' : 'Залишилось отримати'}
              value={
                <Money
                  value={Math.abs(left)}
                  size="sm"
                  className={cn('font-normal', left !== 0 && 'text-ochre-ink')}
                />
              }
            />
          )}
        </>
      )}

      <div className="mt-1 grid gap-0.5 border-t pt-1.5">
        <span className="text-xs text-muted-foreground">Витрати</span>
        <Expandable
          label="Закупівля матеріалів"
          swatch="bg-layer-materials"
          amount={materials}
          groups={groups.materials.groups}
          pending={groups.isPending}
          empty="Матеріалів не записано."
          showQty
        />
        <Expandable
          label="Інші витрати"
          swatch="bg-layer-expenses"
          amount={expenses}
          groups={groups.other.groups}
          pending={groups.isPending}
          empty="Інших витрат не було."
        />
      </div>
      <Line
        className="border-t border-border/60 pt-1.5"
        label={<span className="font-medium">Усього витрат</span>}
        value={<Money value={materials + expenses} size="sm" />}
      />

      {profitStyle === 'headline' && profit !== null && (
        <div className="mt-1 grid gap-1 border-t pt-2.5" data-testid="profit-headline">
          <span className="text-muted-foreground">{shownProfitLabel}</span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Money value={profit} size="xl" tone="auto" className="whitespace-normal!" />
            <MarginBadge profit={profit} price={price} />
          </div>
          {profitNote && <span className="text-xs text-muted-foreground">{profitNote}</span>}
        </div>
      )}

      {profitStyle === 'row' && profit !== null && (
        <div className="mt-2 flex items-center justify-between gap-3 border-t pt-2.5">
          <span className="grid min-w-0 gap-0.5">
            <span className="flex items-center gap-2 text-[15px] font-semibold">
              <span
                className={cn(
                  'size-2.5 shrink-0 rounded-[3px]',
                  loss ? 'bg-layer-loss' : 'bg-layer-profit',
                )}
              />
              {shownProfitLabel}
            </span>
            <span className="num pl-[18px] text-xs text-muted-foreground">
              маржа {formatPercent(marginPercent(profit, price))}
            </span>
          </span>
          <Money value={profit} size="lg" tone="auto" className="shrink-0" />
        </div>
      )}

      {earnings && <EarningsDetails earnings={earnings} profit={profit} />}
    </div>
  )
}

/**
 * «з них заробіток на матеріалах ▾»: розгорнуто — закупівля, ціна для клієнта, різниця; по кожному
 * матеріалу % чи ціна за од.; уже входить у прибуток — не додається. Під ним — прибуток від решти робіт
 * та послуг = прибуток − заробіток на матеріалах (лише віднімання для показу).
 */
function EarningsDetails({ earnings, profit }: { earnings: EarningsLines; profit: number | null }) {
  const negative = earnings.amount < 0
  const rest = profit === null ? null : profit - earnings.amount
  return (
    <div className="mt-1 grid gap-0.5" data-testid="profit-parts">
      <details className="group rounded-lg bg-muted/60" data-testid="materials-earnings">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-1.5 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-1.5">
            з них заробіток на матеріалах
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </span>
          <Money
            value={earnings.amount}
            size="sm"
            className={cn(
              'ml-auto shrink-0 font-semibold',
              negative ? 'text-negative' : 'text-positive',
            )}
          />
        </summary>
        <div className="grid gap-2.5 border-t border-border/60 px-3 pt-2.5 pb-3 text-[13px]">
          <dl className="grid gap-0.5">
            <SumRow label="Закупівельна вартість" value={earnings.materialsBase} />
            <SumRow label="Ціна матеріалів для клієнта" value={earnings.materialsPrice} />
            <SumRow label="Заробіток на матеріалах" value={earnings.amount} strong tone />
          </dl>
          {earnings.rows && earnings.rows.length > 0 && (
            <ul className="grid gap-2.5 border-t border-border/60 pt-2">
              {earnings.rows.map((r) => (
                <EarningsRow key={r.id} row={r} />
              ))}
            </ul>
          )}
          {earnings.workShare !== null && earnings.workShare < 0 && (
            <p className="text-negative">
              Матеріали для клієнта більші за загальну суму — перевірте суму.
            </p>
          )}
          <p className="rounded-md bg-card px-2.5 py-2 text-xs">
            Ця сума вже входить у загальний прибуток і не додається повторно.
          </p>
        </div>
      </details>
      {rest !== null && (
        <Line
          className="px-3"
          label={<span className="text-muted-foreground">Прибуток від решти робіт та послуг</span>}
          value={<Money value={rest} size="sm" tone="auto" className="font-normal" />}
        />
      )}
    </div>
  )
}

/** Матеріал: назва й кількість, різниця; під ними — закупівля, націнка (% чи ціна за од.), для клієнта. */
function EarningsRow({ row }: { row: MarkupRow }) {
  const r = row.record
  const client = recordClientAmount(r)
  const earned = recordMarkup(r)
  const how =
    r.unitPrice !== null && r.unitPrice !== undefined
      ? `по ${formatMoneyExact(r.unitPrice)} за ${row.unit}`
      : r.percent !== null && r.percent !== undefined
        ? `+${String(r.percent).replace('.', ',')} %`
        : 'без націнки'
  return (
    <li className="grid min-w-0 gap-0.5">
      <span className="flex justify-between gap-3">
        <span className="min-w-0 font-medium break-words">
          {row.label} · {formatQty(r.qty ?? 0)} {row.unit}
        </span>
        <span
          className={cn('num shrink-0 font-medium', earned < 0 ? 'text-negative' : 'text-positive')}
        >
          {earned < 0 ? '−' : '+'}
          {formatMoneyExact(Math.abs(earned))}
        </span>
      </span>
      <span className="text-xs break-words text-muted-foreground tabular-nums">
        закупівля {formatMoneyExact(r.cost)} · {how} → для клієнта {formatMoneyExact(client)}
      </span>
    </li>
  )
}

function SumRow({
  label,
  value,
  strong = false,
  tone = false,
}: {
  label: string
  value: number
  strong?: boolean
  /** Колір за знаком (заробіток). */
  tone?: boolean
}) {
  return (
    <div className={cn('flex justify-between gap-3', strong && 'font-semibold')}>
      <dt className={cn('min-w-0', !strong && 'text-muted-foreground')}>{label}</dt>
      <dd className={cn('num', tone && (value < 0 ? 'text-negative' : 'text-positive'))}>
        {formatMoneyExact(value)}
      </dd>
    </div>
  )
}

function Line({
  label,
  value,
  className,
}: {
  label: ReactNode
  value: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex min-h-7 items-center justify-between gap-3', className)}>
      <span className="min-w-0">{label}</span>
      <span className="shrink-0">{value}</span>
    </div>
  )
}

/** Рядок суми, що розгортається в деталізацію; за замовчуванням згорнутий. */
function Expandable({
  label,
  hint,
  swatch,
  amount,
  groups,
  pending,
  empty,
  showQty = false,
}: {
  label: string
  /** Дрібний підпис під назвою. */
  hint?: string
  swatch: string
  amount: number
  groups: CostGroup[]
  pending: boolean
  empty: string
  showQty?: boolean
}) {
  return (
    <details className="group">
      <summary className="-mx-1.5 flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
        <span className={cn('size-2.5 shrink-0 rounded-[3px]', swatch)} />
        <span className="grid min-w-0">
          <span className="text-muted-foreground">{label}</span>
          {hint && <span className="text-xs text-muted-foreground/80">{hint}</span>}
        </span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
        />
        <Money value={amount} size="sm" className="ml-auto font-normal text-foreground/75" />
      </summary>
      <div className="mb-1.5 ml-[18px] grid gap-1 border-l pl-3 text-[13px] text-muted-foreground">
        {pending ? (
          <span className="text-muted-foreground">Завантаження…</span>
        ) : groups.length === 0 ? (
          <span className="text-muted-foreground">{empty}</span>
        ) : (
          groups.map((g) => (
            <div key={g.key} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">
                {g.label}
                {showQty && g.qty !== null && (
                  <span className="text-muted-foreground">
                    {' '}
                    · {formatQty(g.qty)} {g.unit}
                  </span>
                )}
              </span>
              <Money
                value={g.amount}
                size="sm"
                className="shrink-0 font-normal text-muted-foreground"
              />
            </div>
          ))
        )}
      </div>
    </details>
  )
}

/** Маржа як компактний показник поруч із головною сумою прибутку (не конкурує з нею). */
export function MarginBadge({ profit, price }: { profit: number; price: number | null }) {
  return (
    <span className="num inline-flex h-7 shrink-0 items-center gap-1 rounded-full border bg-muted/50 px-2.5 text-[13px] text-muted-foreground">
      маржа
      <span className="font-semibold text-foreground">
        {formatPercent(marginPercent(profit, price))}
      </span>
    </span>
  )
}
