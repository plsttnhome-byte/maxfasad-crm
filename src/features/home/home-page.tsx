import {
  ChevronLeft,
  ChevronRight,
  HandCoins,
  Info,
  PackageCheck,
  PackageMinus,
  Plus,
  Receipt,
  Truck,
  type LucideIcon,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router'
import type { LayoutContext } from '@/app/nav'
import { ProgressBar, Section } from '@/components/shared/blocks'
import { Money } from '@/components/shared/money'
import { ListSkeleton, PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { monthPeriod, overview, previousPeriod, shiftMonth } from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { isLowStock } from '@/lib/calc/stock'
import { backState } from '@/lib/back'
import { formatMoney, formatQty, todayKyiv } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { cn } from '@/lib/utils'
import { BackupReminder } from '../backup/backup-page'
import { useOperations } from '../finance/api'
import { FIRST_MONTH, periodTitle } from '../finance/period'
import { useObjectSummaries } from '../objects/api'
import { ObjectFormSheet } from '../objects/object-form'
import { useItems } from '../stock/api'
import {
  type Comparison,
  compareMoney,
  monthName,
  periodLabel,
  previousMargin,
} from '@/lib/compare'

const PROFIT_NOTE =
  "Розрахунковий прибуток бізнесу: прибуток від завершених об'єктів і продажів матеріалів, з урахуванням списань зі складу та загальних витрат. Не є залишком грошей на рахунку й не враховує витрати, які не внесені в CRM."
const MARGIN_NOTE =
  'Показує, скільки прибутку припадає на кожні 100 грн вартості завершених робіт і фактичних продажів матеріалів.'

const MAX_OBJECTS = 5
const MAX_LOW_ITEMS = 3

/**
 * Головна: місяць → швидкі дії (одразу під рукою) → фінанси (з порівнянням із попереднім) →
 * активні об'єкти → стан складу. Детальна аналітика й операції — у «Фінансах».
 */
export function HomePage() {
  const [params, setParams] = useSearchParams()
  const currentYm = todayKyiv().slice(0, 7)
  const requested = params.get('m')
  // місяць з адреси — лише від січня 2026 до поточного (Київ); інакше — поточний
  const ym =
    requested &&
    /^\d{4}-\d{2}$/.test(requested) &&
    requested >= FIRST_MONTH &&
    requested <= currentYm
      ? requested
      : currentYm
  const setYm = (next: string) =>
    setParams(next === currentYm ? {} : { m: next }, { replace: true })

  const month = monthPeriod(ym)
  const prev = previousPeriod(month)
  const prevYm = prev.from.slice(0, 7)
  const ops = useOperations(prev.from, month.to)
  const all = ops.data ?? []

  return (
    <div className="grid gap-5">
      <PageHeader title="Головна" />
      <BackupReminder />
      <MonthSwitcher ym={ym} canPrev={ym > FIRST_MONTH} canNext={ym < currentYm} onChange={setYm} />
      <QuickActions />

      {ops.isPending ? (
        <ListSkeleton rows={2} />
      ) : (
        <FinanceSummary
          ym={ym}
          prevYm={prevYm}
          cur={overview(all, month, 0)}
          before={overview(all, prev, 0)}
          hasPrevData={all.some((o) => !o.cancelled && o.date >= prev.from && o.date <= prev.to)}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <ActiveObjects />
        <StockState />
      </div>
    </div>
  )
}

function MonthSwitcher({
  ym,
  canPrev,
  canNext,
  onChange,
}: {
  ym: string
  canPrev: boolean
  canNext: boolean
  onChange: (ym: string) => void
}) {
  return (
    <div className="-mt-2 flex items-center gap-2">
      <Button
        variant="outline"
        size="icon"
        aria-label={`Попередній місяць: ${monthName(shiftMonth(ym, -1))}`}
        disabled={!canPrev}
        onClick={() => onChange(shiftMonth(ym, -1))}
      >
        <ChevronLeft />
      </Button>
      <span className="min-w-36 text-center font-display text-lg font-semibold" aria-live="polite">
        {periodTitle(monthPeriod(ym))}
      </span>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Наступний місяць: ${monthName(shiftMonth(ym, 1))}`}
        disabled={!canNext}
        onClick={() => onChange(shiftMonth(ym, 1))}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}

type Overview = ReturnType<typeof overview>

function FinanceSummary({
  ym,
  prevYm,
  cur,
  before,
  hasPrevData,
}: {
  ym: string
  prevYm: string
  cur: Overview
  before: Overview
  hasPrevData: boolean
}) {
  const [note, setNote] = useState<'profit' | 'margin' | null>(null)
  const toggle = (n: 'profit' | 'margin') => setNote((v) => (v === n ? null : n))
  const marginBefore = previousMargin(
    before.profit.marginBusiness,
    periodLabel(monthPeriod(prevYm)),
    hasPrevData,
  )

  return (
    <Section
      title={`Фінанси за ${monthName(ym)}`}
      link={{ to: `/finance?m=${ym}`, label: 'Детальніше' }}
    >
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Kpi
          className="col-span-2 min-[400px]:col-span-1"
          label="Прибуток бізнесу"
          info={{ open: note === 'profit', onToggle: () => toggle('profit') }}
          value={
            <Money
              value={cur.profit.business}
              size="lg"
              tone="auto"
              className="text-base whitespace-normal! sm:text-lg"
            />
          }
          compare={compareMoney(cur.profit.business, before.profit.business, prevYm, hasPrevData)}
        />
        <Kpi
          label="Надійшло"
          value={
            <Money
              value={cur.money.in}
              size="lg"
              className="text-base whitespace-normal! sm:text-lg"
            />
          }
          compare={compareMoney(cur.money.in, before.money.in, prevYm, hasPrevData)}
        />
        <Kpi
          label="Витрачено"
          value={
            <Money
              value={cur.money.out}
              size="lg"
              className="text-base whitespace-normal! sm:text-lg"
            />
          }
          compare={compareMoney(cur.money.out, before.money.out, prevYm, hasPrevData)}
          moreIsBad
        />
        <Kpi
          className="col-span-2 min-[400px]:col-span-1"
          label="Маржинальність бізнесу"
          info={{ open: note === 'margin', onToggle: () => toggle('margin') }}
          value={
            <span className="num font-display text-base font-semibold sm:text-lg">
              {formatPercent(cur.profit.marginBusiness)}
            </span>
          }
          compare={{ text: marginBefore, trend: 'none' }}
        />
      </div>
      {note && (
        <p className="mt-3 flex gap-2 rounded-lg bg-info-soft p-3 text-[13px] text-info">
          <Info className="mt-px size-4 shrink-0" />
          <span>{note === 'profit' ? PROFIT_NOTE : MARGIN_NOTE}</span>
        </p>
      )}
    </Section>
  )
}

function Kpi({
  label,
  value,
  compare,
  info,
  moreIsBad = false,
  className,
}: {
  className?: string
  label: string
  value: ReactNode
  compare: Comparison
  info?: { open: boolean; onToggle: () => void }
  moreIsBad?: boolean
}) {
  const good = moreIsBad ? compare.trend === 'down' : compare.trend === 'up'
  const bad = moreIsBad ? compare.trend === 'up' : compare.trend === 'down'
  return (
    <div className={cn('grid min-w-0 content-start gap-1 rounded-lg bg-muted/50 p-3', className)}>
      <span className="flex items-center gap-1 text-[13px] text-muted-foreground">
        {label}
        {info && (
          <button
            type="button"
            aria-label={`Що таке «${label}»?`}
            aria-expanded={info.open}
            onClick={info.onToggle}
            className="-my-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Info className="size-3.5" />
          </button>
        )}
      </span>
      {value}
      <span
        className={cn(
          'text-xs break-words',
          good ? 'text-positive' : bad ? 'text-negative' : 'text-muted-foreground',
        )}
      >
        {compare.text}
      </span>
    </div>
  )
}

/** Активні об'єкти: компактний список (до 5) і посилання на всі. */
function ActiveObjects() {
  const summaries = useObjectSummaries()
  const active = (summaries.data ?? []).filter((o) => !o.archived_at && !o.completed_at)

  return (
    <Section
      title="Активні об'єкти"
      link={active.length > 0 ? { to: '/objects', label: `Усі (${active.length})` } : undefined}
      flush
    >
      {summaries.isPending ? (
        <div className="p-4 pt-1">
          <ListSkeleton rows={2} />
        </div>
      ) : active.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">Активних об'єктів немає.</p>
      ) : (
        <ul className="divide-y">
          {active.slice(0, MAX_OBJECTS).map((o) => {
            // загальна сума для клієнта (матеріали її не змінюють)
            const price = o.total_price === null ? null : toKopecks(o.total_price)
            const paid = toKopecks(o.paid)
            return (
              <li key={o.id}>
                <Link
                  to={`/objects/${o.id}`}
                  state={backState('Головна')}
                  className="grid min-w-0 gap-2 px-4 py-3 transition-colors hover:bg-muted/60"
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="text-[15px] leading-snug font-semibold break-words">
                      {o.address}
                    </span>
                    <span className="text-[13px] break-words text-muted-foreground">
                      {[o.client_name, o.status_name].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {price !== null && price > 0 && (
                    <span className="grid gap-1.5">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
                        <span>
                          Оплачено {formatMoney(paid)} з {formatMoney(price)}
                        </span>
                        {o.expected_profit !== null && (
                          <span>
                            очікуваний прибуток{' '}
                            <Money value={toKopecks(o.expected_profit)} tone="auto" size="sm" />
                          </span>
                        )}
                      </span>
                      <ProgressBar value={paid / price} label={`Оплачено: ${o.address}`} />
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

/** Швидкі дії — наявні форми CRM. */
function QuickActions() {
  const { openQuickAction } = useOutletContext<LayoutContext>()
  const navigate = useNavigate()
  const [creatingObject, setCreatingObject] = useState(false)
  const actions: { label: string; icon: LucideIcon; onClick: () => void }[] = [
    { label: "Новий об'єкт", icon: Plus, onClick: () => setCreatingObject(true) },
    { label: 'Додати оплату', icon: HandCoins, onClick: () => openQuickAction('payment') },
    { label: 'Додати витрату', icon: Receipt, onClick: () => openQuickAction('expense') },
    { label: 'Нова закупівля', icon: Truck, onClick: () => openQuickAction('purchase') },
  ]
  return (
    <section aria-label="Швидкі дії">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {actions.map(({ label, icon: Icon, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            className="flex min-h-12 min-w-0 items-center gap-2 rounded-lg border bg-card px-3 py-2 text-left text-sm leading-tight font-semibold transition-colors hover:bg-muted/60"
          >
            <Icon className="size-[18px] shrink-0 text-ochre-ink" />
            <span className="min-w-0 break-words">{label}</span>
          </button>
        ))}
      </div>
      <ObjectFormSheet
        open={creatingObject}
        onOpenChange={setCreatingObject}
        onSaved={(id) => void navigate(`/objects/${id}`)}
      />
    </section>
  )
}

/** Стан складу: позиції на мінімальному залишку або нижче (те саме правило, що й на Складі). */
function StockState() {
  const items = useItems()
  const active = (items.data ?? []).filter((i) => !i.archived_at)
  const low = active.filter(isLowStock)

  return (
    <Section title="Стан складу" link={{ to: '/stock', label: 'Склад' }}>
      {items.isPending ? (
        <ListSkeleton rows={1} />
      ) : low.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <PackageCheck className="size-4 shrink-0 text-positive" />
          {active.length === 0 ? 'Товарів на складі ще немає.' : 'Залишки в нормі.'}
        </p>
      ) : (
        <div className="grid gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <PackageMinus className="size-4 shrink-0 text-ochre-ink" />
            {lowText(low.length)}
          </p>
          <ul className="grid gap-1.5 text-[13px]">
            {low.slice(0, MAX_LOW_ITEMS).map((i) => (
              <li key={i.id}>
                <Link
                  to={`/stock/items/${i.id}`}
                  className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 hover:underline"
                >
                  <span className="min-w-0 break-words">{i.name}</span>
                  <span className="text-muted-foreground">
                    {formatQty(i.stock_qty)} з мін. {formatQty(i.min_stock)} {i.unit?.name ?? ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {low.length > MAX_LOW_ITEMS && (
            <span className="text-xs text-muted-foreground">
              і ще {low.length - MAX_LOW_ITEMS} — у розділі «Склад»
            </span>
          )}
        </div>
      )}
    </Section>
  )
}

/** «1 позиція / 3 позиції / 5 позицій на мінімумі або нижче». */
function lowText(n: number): string {
  const r = new Intl.PluralRules('uk-UA').select(n)
  const word = r === 'one' ? 'позиція' : r === 'few' ? 'позиції' : 'позицій'
  return `${n} ${word} на мінімумі або нижче`
}
