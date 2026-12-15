import { ChevronDown, Pencil } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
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
 * Гроші об'єкта двома блоками (міграція 20261215150000, «Огляд» погоджено 15.12.2026):
 *  «Для клієнта» — як чек: кожен матеріал за ціною для клієнта, «Решта — за роботу» (розрахунок, а не
 *    окремо погоджена ціна робіт), загальна сума для клієнта, (оплати);
 *  «Мій прибуток» — клієнт платить − закупівля матеріалів ▾ − інші витрати ▾ = прибуток (за потреби),
 *    з них на роботі й на матеріалах (заробіток на матеріалах уже всередині прибутку).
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
  showProfit = true,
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
  /** Показати «Отримано» і «Залишилось / Переплата» під загальною сумою (вікно завершення). */
  paid?: number
  onEditPrice?: () => void
  /**
   * Підсумковий рядок «= прибуток + маржа». На картці об'єкта вимкнено — прибуток і маржа вже
   * у верхньому блоці; у вікні завершення лишається як підсумок перед підтвердженням.
   */
  showProfit?: boolean
  /** Матеріали для клієнта й заробіток на них; `null` — матеріалів немає (чи завершено до 15.12). */
  earnings?: EarningsLines | null
}) {
  const groups = useObjectCostGroups(objectId)
  const left = price === null || paid === undefined ? null : price - paid
  const loss = profit !== null && profit < 0
  const rows = earnings?.rows ?? []
  const earned = earnings?.amount ?? 0
  const fromWork = profit === null ? null : profit - earned

  return (
    <div className="grid gap-4 text-sm">
      {/* ---------- Для клієнта: як чек ---------- */}
      <section aria-label="Для клієнта" className="grid gap-1.5">
        <h3 className="text-[13px] font-semibold text-muted-foreground">Для клієнта</h3>
        {rows.map((r) => (
          <ClientMaterialLine key={r.id} row={r} />
        ))}
        {earnings && earnings.workShare !== null && (
          <Line
            label={
              <span className="grid gap-0.5">
                <span>Решта — за роботу</span>
                <span className="text-xs text-muted-foreground">
                  загальна сума мінус матеріали для клієнта
                </span>
              </span>
            }
            value={
              <Money
                value={earnings.workShare}
                size="sm"
                className={cn('font-normal', earnings.workShare < 0 && 'text-negative')}
              />
            }
          />
        )}
        {earnings && earnings.workShare !== null && earnings.workShare < 0 && (
          <p className="text-[13px] text-negative">
            Матеріали для клієнта більші за загальну суму — перевірте суму.
          </p>
        )}
        <Line
          className={cn(rows.length > 0 && 'border-t border-border/60 pt-1.5')}
          label={
            <span className="flex items-center gap-1 font-semibold">
              Загальна сума для клієнта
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
      </section>

      {/* ---------- Мій прибуток ---------- */}
      <section aria-label="Мій прибуток" className="grid gap-1.5 border-t pt-3">
        <h3 className="text-[13px] font-semibold text-muted-foreground">Мій прибуток</h3>
        <Line
          label="Клієнт платить"
          value={
            price === null ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              <Money value={price} size="sm" className="font-normal" />
            )
          }
        />
        <div className="grid gap-0.5">
          <Expandable
            label="Витрати на матеріали"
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
          label={<span className="font-medium">Собівартість</span>}
          value={<Money value={materials + expenses} size="sm" />}
        />

        {showProfit && profit !== null && (
          <div className="mt-1 flex items-center justify-between gap-3 border-t pt-2.5">
            <span className="grid min-w-0 gap-0.5">
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <span
                  className={cn(
                    'size-2.5 shrink-0 rounded-[3px]',
                    loss ? 'bg-layer-loss' : 'bg-layer-profit',
                  )}
                />
                {loss
                  ? profitLabel.replace('прибуток', 'збиток').replace('Прибуток', 'Збиток')
                  : profitLabel}
              </span>
              <span className="num pl-[18px] text-xs text-muted-foreground">
                маржа {formatPercent(marginPercent(profit, price))}
              </span>
            </span>
            <Money value={profit} size="lg" tone="auto" className="shrink-0" />
          </div>
        )}
        {/* поділ прибутку — лише коли на матеріалах щось зароблено */}
        {earnings && earned !== 0 && fromWork !== null && (
          <dl
            className="grid gap-0.5 rounded-lg bg-muted/60 px-3 py-2 text-[13px]"
            data-testid="profit-split"
          >
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">з них на роботі</dt>
              <dd className="num">{formatMoneyExact(fromWork)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">з них на матеріалах</dt>
              <dd className={cn('num', earned < 0 ? 'text-negative' : 'text-positive')}>
                {formatMoneyExact(earned)}
              </dd>
            </div>
            <p className="pt-0.5 text-xs text-muted-foreground">
              Заробіток на матеріалах уже входить у прибуток — окремо не додається.
            </p>
          </dl>
        )}
      </section>
    </div>
  )
}

/**
 * Матеріал у блоці «Для клієнта»: назва й кількість, ціна для клієнта; під ними — як її отримано
 * («+30 %» чи «× 380 грн») і скільки на ньому заробіток.
 */
function ClientMaterialLine({ row }: { row: MarkupRow }) {
  const r = row.record
  const client = recordClientAmount(r)
  const earned = recordMarkup(r)
  const how =
    r.unitPrice !== null && r.unitPrice !== undefined
      ? `× ${formatMoneyExact(r.unitPrice)}`
      : r.percent !== null && r.percent !== undefined
        ? `+${String(r.percent).replace('.', ',')} %`
        : 'за закупівлею'
  return (
    <div className="grid min-w-0 gap-0.5">
      <span className="flex justify-between gap-3">
        <span className="min-w-0 break-words">
          {row.label} · {formatQty(r.qty ?? 0)} {row.unit} {how}
        </span>
        <Money value={client} size="sm" className="shrink-0 font-normal" />
      </span>
      <span className="num text-xs text-muted-foreground">
        закупівля {formatMoneyExact(r.cost)} · заробіток{' '}
        <span className={earned < 0 ? 'text-negative' : 'text-positive'}>
          {earned < 0 ? '−' : '+'}
          {formatMoneyExact(Math.abs(earned))}
        </span>
      </span>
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
  swatch,
  amount,
  groups,
  pending,
  empty,
  showQty = false,
}: {
  label: string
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
        <span className="min-w-0 text-muted-foreground">{label}</span>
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
