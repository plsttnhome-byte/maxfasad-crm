import {
  Archive,
  ArchiveRestore,
  ArrowDownLeft,
  ArrowUpRight,
  ClipboardCheck,
  MoreHorizontal,
  Trash2,
  ShoppingCart,
  CircleCheck,
  Package,
  PackageMinus,
  Pencil,
  Plus,
  Search,
  TriangleAlert,
  Truck,
  X,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { CancelledBlock, PagedRows } from '@/components/shared/paged-history'
import { ListRow, Section, StatusPill } from '@/components/shared/blocks'
import { DateRangeFilter } from '@/components/shared/date-range-filter'
import { PageTabs, SearchField, Segmented } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { ConfirmDialog } from '@/components/shared/form'
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { type Column, ResponsiveTable } from '@/components/shared/responsive-table'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { LayoutContext } from '@/app/nav'
import { type DateRange, inRange, isRangeActive, NO_RANGE } from '@/lib/calc/date-range'
import { isLowStock, replenishQty } from '@/lib/calc/stock'
import { errorMessage } from '@/lib/errors'
import { formatCount, formatDate, formatMoney, formatPriceShort, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { cn } from '@/lib/utils'
import {
  type Item,
  type StockRow,
  itemGroups,
  useItems,
  useDeleteItem,
  useItemInEstimates,
  useSetItemArchived,
  useStockHistory,
} from './api'
import { AdjustmentFormSheet } from './adjustment-form'
import { adjustReasonLabel } from './adjustments'
import { ItemFormSheet } from './item-form'
import { PurchaseFormSheet } from './purchase-form'
import { StockRecordSheet } from './record-sheet'
import { SaleFormSheet } from '../sales/sale-form'
import { SaleSheet } from '../sales/sale-sheet'
import { UsageFormSheet } from './usage-form'

type Tab = 'items' | 'history'
const TABS: { value: Tab; label: string }[] = [
  { value: 'items', label: 'Товари' },
  { value: 'history', label: 'Історія' },
]

export function StockPage() {
  const [params, setParams] = useSearchParams()
  // окремої вкладки «Закупівлі» більше немає: старе посилання ?tab=purchases
  // відкриває «Історію» з фільтром «Надходження»
  const legacyPurchases = params.get('tab') === 'purchases'
  const tab: Tab = legacyPurchases
    ? 'history'
    : (TABS.find((t) => t.value === params.get('tab'))?.value ?? 'items')

  return (
    <div className="grid gap-5">
      {/* шапка: заголовок, під ним — розділи складу; «Нова закупівля» — на вкладці «Товари» */}
      <div className="grid gap-3">
        <PageHeader className="mb-0 md:mb-0" title="Склад" />
        <PageTabs
          label="Розділи складу"
          value={tab}
          onChange={(t) => setParams(t === 'items' ? {} : { tab: t }, { replace: true })}
          options={TABS}
        />
      </div>
      {tab === 'items' && <ItemsTab />}
      {tab === 'history' && (
        <MovementsTab initialDirection={legacyPurchases ? 'purchase' : 'all'} />
      )}
    </div>
  )
}

/**
 * «+ Нова закупівля» — на вкладці «Товари», у картці вартості складу.
 * Новий товар створюється у формі закупівлі («+ Новий» біля вибору товару).
 */
function NewPurchaseButton() {
  const { openQuickAction } = useOutletContext<LayoutContext>()
  return (
    <Button
      variant="accent"
      className="w-full md:w-fit"
      onClick={() => openQuickAction('purchase')}
    >
      <Plus /> Нова закупівля
    </Button>
  )
}

type ItemFilter = 'active' | 'low' | 'archived'

function ItemsTab() {
  const items = useItems()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ItemFilter>('active')
  const [group, setGroup] = useState('all')
  const listRef = useRef<HTMLDivElement>(null)
  const showReplenish = () => {
    setFilter('low')
    setGroup('all')
    setQuery('')
    requestAnimationFrame(() =>
      listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    )
  }

  const all = items.data ?? []
  const active = all.filter((i) => !i.archived_at)
  const low = active.filter(isLowStock)
  const stockValue = active.reduce((s, i) => s + toKopecks(i.stock_value), 0)
  const groups = itemGroups(active)

  const q = query.trim().toLowerCase()
  const list = all.filter((i) => {
    if (filter === 'archived' ? !i.archived_at : i.archived_at) return false
    if (filter === 'low' && !isLowStock(i)) return false
    if (group !== 'all' && i.group_name !== group) return false
    return !q || i.name.toLowerCase().includes(q) || i.group_name.toLowerCase().includes(q)
  })

  const columns: Column<Item>[] = [
    {
      key: 'name',
      header: 'Товар',
      cell: (i) => (
        <span className="grid">
          <span className="font-semibold">{i.name}</span>
          {i.group_name && <span className="text-xs text-muted-foreground">{i.group_name}</span>}
        </span>
      ),
    },
    {
      key: 'qty',
      header: 'Залишок',
      align: 'right',
      cell: (i) => (
        <span className="inline-flex items-center gap-1.5">
          {isLowStock(i) && (
            <TriangleAlert className="size-4 text-ochre-ink" aria-label="Потрібно поповнити" />
          )}
          {formatQty(i.stock_qty)} {i.unit?.name}
        </span>
      ),
    },
    {
      key: 'avg',
      header: 'Собівартість од.',
      align: 'right',
      cell: (i) => (i.avg_cost === null ? '—' : formatPriceShort(i.avg_cost)),
    },
    {
      key: 'value',
      header: 'Вартість',
      align: 'right',
      cell: (i) => <Money value={toKopecks(i.stock_value)} size="sm" />,
    },
  ]

  return (
    <div className="grid gap-4">
      {/* Вартість складу — головний показник; під ним компактний рядок «Потрібно поповнити».
          «Нова закупівля» — у тій самій картці: на телефоні внизу під лінією, на всю ширину;
          від 768 px — праворуч від суми */}
      <Section className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="grid min-w-0 gap-0.5">
          <span className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
            <span className="font-semibold text-muted-foreground">Вартість складу</span>
            <span className="text-xs text-muted-foreground">за собівартістю</span>
          </span>
          <Money
            value={stockValue}
            size="xl"
            className="[overflow-wrap:anywhere] whitespace-normal!"
          />
        </div>
        <div className="grid md:col-span-2">
          <ReplenishKpi count={low.length} onShow={showReplenish} />
        </div>
        {/* лінія лише під рядком «Поповнити»: спокійний рядок «Усі товари…» вже має свою */}
        <div
          className={cn(
            'grid md:col-start-2 md:row-start-1 md:items-center md:border-0 md:pt-0',
            low.length > 0 && 'border-t pt-3',
          )}
        >
          <NewPurchaseButton />
        </div>
      </Section>
      <SearchField
        label="Пошук товарів"
        placeholder="Назва або група"
        value={query}
        onChange={setQuery}
      />
      <Segmented
        label="Які товари"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'active', label: 'Активні', count: active.length },
          { value: 'low', label: 'Поповнити', count: low.length },
          { value: 'archived', label: 'Архів', count: all.length - active.length },
        ]}
      />
      {groups.length > 0 && filter !== 'archived' && (
        <Segmented
          label="Група"
          value={group}
          onChange={setGroup}
          options={[
            { value: 'all', label: 'Усі групи' },
            ...groups.map((g) => ({ value: g, label: g })),
          ]}
        />
      )}

      {items.isPending && <ListSkeleton />}
      {items.isError && (
        <ErrorState message={errorMessage(items.error)} onRetry={() => void items.refetch()} />
      )}
      <div ref={listRef} className="-mt-4 scroll-mt-20" aria-hidden />
      {items.isSuccess && filter === 'low' && <ReplenishList items={list} />}
      {items.isSuccess &&
        filter !== 'low' &&
        (list.length > 0 ? (
          <ResponsiveTable
            label="Товари на складі"
            rows={list}
            columns={columns}
            rowKey={(i) => i.id}
            onRowClick={(i) => void navigate(`/stock/items/${i.id}`)}
            card={(i) => (
              <ListRow
                to={`/stock/items/${i.id}`}
                icon={Package}
                iconDesktopOnly
                title={i.name}
                subtitle={[
                  `${formatQty(i.stock_qty)} ${i.unit?.name ?? ''}`,
                  i.avg_cost !== null ? `${formatPriceShort(i.avg_cost)}/од.` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                trailing={
                  <span className="grid justify-items-end gap-0.5">
                    <Money value={toKopecks(i.stock_value)} size="sm" />
                    {isLowStock(i) && <StatusPill tone="warning">Поповнити</StatusPill>}
                  </span>
                }
              />
            )}
          />
        ) : (
          <EmptyState
            icon={Package}
            title={
              query || filter !== 'active' || group !== 'all'
                ? 'Нічого не знайдено'
                : 'Ще немає товарів'
            }
          >
            {!query &&
              filter === 'active' &&
              'Натисніть «Закупівля» — новий товар можна створити прямо у формі закупівлі.'}
          </EmptyState>
        ))}
    </div>
  )
}

const ITEM_FORMS = { one: 'товар', few: 'товари', many: 'товарів' }

/**
 * «Потрібно поповнити» — компактний рядок: скільки різних товарів на мінімумі або нижче;
 * натискання показує їх список (фільтр «Поповнити»).
 */
function ReplenishKpi({ count, onShow }: { count: number; onShow: () => void }) {
  if (count === 0) {
    return (
      <p className="flex items-center gap-1.5 border-t pt-3 text-[13px] text-muted-foreground">
        <CircleCheck className="size-4 shrink-0 text-positive" /> Усі товари вище мінімального
        залишку
      </p>
    )
  }
  return (
    <button
      type="button"
      onClick={onShow}
      aria-label={`Потрібно поповнити: ${formatCount(count, ITEM_FORMS)}. Показати`}
      className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg bg-ochre-soft px-3 py-2 text-left text-sm text-ochre-ink transition-colors hover:bg-ochre-soft/70"
    >
      <TriangleAlert aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Поповнити: <span className="num font-semibold">{formatCount(count, ITEM_FORMS)}</span>
      </span>
      <span className="shrink-0 font-semibold underline-offset-2 hover:underline">Показати ›</span>
    </button>
  )
}

/**
 * Список «Потрібно поповнити». Ієрархія однакова на телефоні й комп'ютері: ліворуч — назва й
 * «є X з мінімуму Y», праворуч — найпомітніше «Докупити +N од.». Розрахунки — ті самі.
 */
function ReplenishList({ items }: { items: Item[] }) {
  const navigate = useNavigate()
  if (items.length === 0) {
    return (
      <EmptyState icon={CircleCheck} title="Усі товари в нормі">
        Усі товари вище свого мінімального залишку.
      </EmptyState>
    )
  }
  const unitOf = (i: Item) => i.unit?.name ?? ''
  /** «є 120 з мінімуму 150 шт» або «немає на складі · мінімум 10 упаковка» */
  const stockLine = (i: Item) =>
    Number(i.stock_qty) === 0 ? (
      <>
        <span className="font-semibold text-ochre-ink">немає на складі</span> · мінімум{' '}
        <span className="num">{formatQty(i.min_stock)}</span> {unitOf(i)}
      </>
    ) : (
      <>
        є <span className="num font-semibold text-foreground">{formatQty(i.stock_qty)}</span> з
        мінімуму <span className="num">{formatQty(i.min_stock)}</span> {unitOf(i)}
      </>
    )
  // у таблиці підпис «докупити» вже в заголовку колонки
  const buy = (i: Item, label = true) => (
    <span className="grid justify-items-end leading-tight">
      {label && <span className="text-xs text-muted-foreground">докупити</span>}
      {replenishQty(i) > 0 ? (
        <span className="text-[17px] font-semibold whitespace-nowrap text-ochre-ink">
          <span className="num">+{formatQty(replenishQty(i))}</span>{' '}
          <span className="text-sm font-medium">{unitOf(i)}</span>
        </span>
      ) : (
        // рівно на мінімумі: бракує 0 — замість «+0» пояснення
        <span className="text-sm font-semibold whitespace-nowrap text-ochre-ink">на мінімумі</span>
      )}
    </span>
  )
  const columns: Column<Item>[] = [
    {
      key: 'name',
      header: 'Товар',
      cell: (i) => (
        <span className="grid gap-0.5">
          <span className="font-semibold [overflow-wrap:anywhere]">{i.name}</span>
          <span className="text-[13px] text-muted-foreground">{stockLine(i)}</span>
        </span>
      ),
    },
    { key: 'buy', header: 'Докупити', align: 'right', cell: (i) => buy(i, false) },
  ]
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">
        {formatCount(items.length, ITEM_FORMS)} на мінімальному залишку або нижче. «Докупити» —
        скільки бракує до мінімуму.
      </p>
      <ResponsiveTable
        label="Товари, які потрібно поповнити"
        rows={items}
        columns={columns}
        rowKey={(i) => i.id}
        onRowClick={(i) => void navigate(`/stock/items/${i.id}`)}
        card={(i) => (
          <Link
            to={`/stock/items/${i.id}`}
            className="flex min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60"
          >
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="font-semibold [overflow-wrap:anywhere]">{i.name}</span>
              <span className="text-[13px] text-muted-foreground">{stockLine(i)}</span>
            </span>
            {buy(i)}
          </Link>
        )}
      />
    </div>
  )
}

/** Рядок руху складу: «+» надходження, «−» списання на об'єкт або продаж. */
function MovementRow({
  r,
  onOpen,
  showItem = true,
}: {
  r: StockRow
  onOpen: () => void
  showItem?: boolean
}) {
  const isPurchase = r.kind === 'purchase'
  const isSale = r.kind === 'sale'
  const isAdjust = r.kind === 'adjustment'
  const inflow = isPurchase || (isAdjust && Boolean(r.is_inflow))
  const unit = r.unit_name ?? ''
  const qty = `${inflow ? '+' : '−'}${formatQty(r.qty)} ${unit}`
  const where = isSale
    ? `продаж · ${r.buyer ?? 'роздріб'}`
    : isAdjust
      ? adjustReasonLabel(r.reason).toLowerCase()
      : r.object_address
  return (
    <ListRow
      icon={
        isPurchase
          ? ArrowDownLeft
          : isSale
            ? ShoppingCart
            : isAdjust
              ? ClipboardCheck
              : ArrowUpRight
      }
      onClick={onOpen}
      title={
        <span className="flex flex-wrap items-center gap-x-2">
          {showItem
            ? r.item_name
            : isPurchase
              ? 'Закупівля'
              : isAdjust
                ? adjustReasonLabel(r.reason)
                : where}
          {r.cancelled_at && <StatusPill tone="muted">Скасовано</StatusPill>}
        </span>
      }
      subtitle={[
        formatDate(r.date ?? ''),
        isPurchase
          ? `${formatPriceShort(r.unit_cost)}/од.`
          : showItem
            ? where
            : isSale
              ? 'собівартість'
              : isAdjust
                ? inflow
                  ? 'на склад'
                  : 'списано'
                : "на об'єкт",
        r.comment,
      ]
        .filter(Boolean)
        .join(' · ')}
      trailing={
        <span className={r.cancelled_at ? 'grid text-muted-foreground line-through' : 'grid'}>
          <span className={inflow ? 'num font-semibold text-positive' : 'num font-semibold'}>
            {qty}
          </span>
          <Money
            value={toKopecks(r.amount)}
            size="sm"
            className="font-normal text-muted-foreground"
          />
        </span>
      }
    />
  )
}

type Direction = 'all' | 'purchase' | 'usage' | 'sale' | 'adjustment'

/**
 * Історія руху з фільтром напрямку (закупівлі — «Надходження»): активні — по 10 із «Показати ще»,
 * скасовані — окремим згорнутим блоком унизу. Пошук, напрямок і дата діють на всю історію.
 */
function MovementsTab({ initialDirection = 'all' }: { initialDirection?: Direction }) {
  const history = useStockHistory()
  const [direction, setDirection] = useState<Direction>(initialDirection)
  const [openedSale, setOpenedSale] = useState<string | null>(null)
  const [opened, setOpened] = useState<StockRow | null>(null)
  const [query, setQuery] = useState('')
  const [range, setRange] = useState<DateRange>(NO_RANGE)

  const all = history.data ?? []
  const byKind = all.filter((r) => direction === 'all' || r.kind === direction)
  const q = query.trim().toLowerCase()
  // пошук, напрямок і дата діють разом
  const searched = byKind.filter(
    (r) =>
      inRange(r.date, range) &&
      (!q ||
        [r.item_name, r.object_address, r.comment, r.reason && adjustReasonLabel(r.reason)].some(
          (s) => (s ?? '').toLowerCase().includes(q),
        )),
  )
  const filtered = Boolean(q) || isRangeActive(range)
  const active = searched.filter((r) => !r.cancelled_at)
  const cancelled = searched.filter((r) => r.cancelled_at)
  const resetKey = JSON.stringify([direction, q, range])
  const rowsOf = (list: readonly StockRow[], className: string) => (
    <div className={className}>
      {list.map((r) => (
        <MovementRow
          key={`${r.kind}-${r.id}`}
          r={r}
          onOpen={() => (r.kind === 'sale' ? setOpenedSale(r.sale_id) : setOpened(r))}
        />
      ))}
    </div>
  )

  return (
    <div className="grid gap-4">
      <div className="flex min-w-0 gap-2">
        <div className="min-w-0 flex-1">
          <SearchField
            label="Пошук руху"
            placeholder="Товар, об'єкт або коментар"
            value={query}
            onChange={setQuery}
          />
        </div>
        <DateRangeFilter value={range} onChange={setRange} />
      </div>
      <Segmented
        label="Напрямок"
        value={direction}
        onChange={setDirection}
        options={[
          { value: 'all', label: 'Усі' },
          { value: 'purchase', label: 'Надходження' },
          { value: 'usage', label: "На об'єкти" },
          { value: 'sale', label: 'Продажі' },
          { value: 'adjustment', label: 'Списання' },
        ]}
      />
      {history.isPending && <ListSkeleton />}
      {history.isError && (
        <ErrorState message={errorMessage(history.error)} onRetry={() => void history.refetch()} />
      )}
      {history.isSuccess && (
        <PagedRows
          rows={active}
          resetKey={resetKey}
          empty={
            <EmptyState
              icon={direction === 'purchase' ? Truck : Package}
              title={
                filtered
                  ? 'Нічого не знайдено'
                  : cancelled.length > 0
                    ? 'Активних записів немає'
                    : direction === 'purchase'
                      ? 'Закупівель ще немає'
                      : 'Руху ще немає'
              }
            />
          }
        >
          {(list) => rowsOf(list, 'min-w-0 divide-y overflow-hidden rounded-xl border bg-card')}
        </PagedRows>
      )}
      {history.isSuccess && (
        <CancelledBlock rows={cancelled} resetKey={resetKey}>
          {(list) => rowsOf(list, 'divide-y')}
        </CancelledBlock>
      )}
      <StockRecordSheet record={opened} onClose={() => setOpened(null)} />
      <SaleSheet saleId={openedSale} onClose={() => setOpenedSale(null)} />
    </div>
  )
}

/**
 * Історія руху товару: пошук і фільтр дат на всю історію; активні — спершу 10 останніх,
 * «Показати ще» додає наступні 10; скасовані — окремим згорнутим блоком унизу (теж по 10).
 * Дані завантажені повністю — показ лише ділиться на порції; зміна пошуку чи дат — знову перші 10.
 */
function ItemHistory({
  rows,
  isPending,
  onOpen,
}: {
  rows: StockRow[]
  isPending: boolean
  onOpen: (r: StockRow) => void
}) {
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [range, setRange] = useState<DateRange>(NO_RANGE)
  const q = query.trim().toLowerCase()
  const resetKey = JSON.stringify([q, range])

  const matching = rows.filter(
    (r) =>
      inRange(r.date, range) &&
      (!q ||
        [r.object_address, r.buyer, r.comment, r.reason && adjustReasonLabel(r.reason)].some((s) =>
          (s || '').toLowerCase().includes(q),
        )),
  )
  const active = matching.filter((r) => !r.cancelled_at)
  const cancelled = matching.filter((r) => r.cancelled_at)
  const filtered = Boolean(q) || isRangeActive(range)
  const rowsOf = (list: readonly StockRow[], className = 'divide-y border-t') => (
    <div className={className}>
      {list.map((r) => (
        <MovementRow key={`${r.kind}-${r.id}`} r={r} showItem={false} onOpen={() => onOpen(r)} />
      ))}
    </div>
  )

  return (
    <Section flush>
      {/* шапка в один рядок: заголовок (або поле пошуку) і компактні пошук / дата */}
      <div className="flex min-h-12 items-center gap-2 px-4 py-1.5">
        {searchOpen ? (
          <div className="min-w-0 flex-1">
            <SearchField
              compact
              autoFocus
              label="Пошук в історії товару"
              placeholder="Об'єкт, покупець, коментар"
              value={query}
              onChange={setQuery}
            />
          </div>
        ) : (
          <h2 className="min-w-0 flex-1 text-sm font-semibold text-muted-foreground">
            Історія руху
          </h2>
        )}
        {rows.length > 0 && (
          <>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={searchOpen ? 'Закрити пошук' : 'Пошук в історії'}
              aria-pressed={searchOpen}
              onClick={() => {
                if (searchOpen) setQuery('')
                setSearchOpen((v) => !v)
              }}
            >
              {searchOpen ? <X /> : <Search />}
            </Button>
            <DateRangeFilter compact value={range} onChange={setRange} />
          </>
        )}
      </div>
      {isPending ? (
        <div className="p-4 pt-1">
          <ListSkeleton rows={2} />
        </div>
      ) : (
        <>
          <PagedRows
            rows={active}
            resetKey={resetKey}
            inset
            empty={
              <p className="px-4 pb-4 text-sm text-muted-foreground">
                {filtered
                  ? 'Нічого не знайдено.'
                  : cancelled.length > 0
                    ? 'Активних записів немає.'
                    : 'Руху ще немає.'}
              </p>
            }
          >
            {(list) => rowsOf(list)}
          </PagedRows>
          <CancelledBlock rows={cancelled} resetKey={resetKey} inset>
            {(list) => rowsOf(list, 'divide-y')}
          </CancelledBlock>
        </>
      )}
    </Section>
  )
}

/** Картка товару: залишок, собівартість, мінімум, ціна продажу, дії, історія руху. */
export function ItemPage() {
  const { id } = useParams()
  const items = useItems()
  const history = useStockHistory(id)
  const archive = useSetItemArchived()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [buying, setBuying] = useState(false)
  const [using, setUsing] = useState(false)
  const [opened, setOpened] = useState<StockRow | null>(null)
  const [openedSale, setOpenedSale] = useState<string | null>(null)
  const [selling, setSelling] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const inEstimates = useItemInEstimates(id)
  const deleteItem = useDeleteItem()
  const setArchived = (value: boolean) => {
    if (!id) return
    archive.mutate(
      { id, archived: value },
      {
        onSuccess: () =>
          toast.success(value ? 'Товар перенесено в архів' : 'Товар повернуто з архіву'),
        onError: (e) => toast.error(errorMessage(e)),
      },
    )
  }

  if (items.isPending) return <ListSkeleton rows={3} />
  if (items.isError)
    return <ErrorState message={errorMessage(items.error)} onRetry={() => void items.refetch()} />
  const item = items.data.find((i) => i.id === id)
  if (!item) {
    return (
      <EmptyState
        icon={Package}
        title="Товар не знайдено"
        action={<Button onClick={() => void navigate('/stock')}>До складу</Button>}
      />
    )
  }

  const archived = Boolean(item.archived_at)
  const unit = item.unit?.name ?? ''
  const zero = Number(item.stock_qty) === 0

  const restock = isLowStock(item)
  const rows = history.data ?? []
  // видалити можна лише товар без жодного запису (скасовані й рядки кошторису теж рахуються)
  const canDelete =
    history.isSuccess && rows.length === 0 && inEstimates.isSuccess && !inEstimates.data
  const lastDate = rows
    .filter((r) => !r.cancelled_at)
    .reduce<string | null>((m, r) => (r.date && (!m || r.date > m) ? r.date : m), null)
  const actionHint = archived
    ? 'Товар в архіві: нових закупівель, використань і продажів немає.'
    : zero
      ? 'На складі 0 — спершу додайте закупівлю.'
      : null

  return (
    // Телефон: шапка → показники → дії → історія. Від 768 px дії переходять у шапку праворуч,
    // показники й історія — на всю ширину.
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:gap-x-6">
      <PageHeader
        className="mb-0 md:mb-0"
        title={item.name}
        back={{ to: '/stock', label: 'Склад' }}
        titleAction={
          <span className="flex">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Змінити товар"
              title="Змінити товар"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => setEditing(true)}
            >
              <Pencil />
            </Button>
            {/* рідкісні дії — у меню, без постійного місця в картці */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Інші дії з товаром"
                  title="Інші дії"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                {!archived && (
                  <DropdownMenuItem disabled={zero} onSelect={() => setAdjusting(true)}>
                    <ClipboardCheck /> Списати
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={archive.isPending}
                  onSelect={() => (archived ? setArchived(false) : setConfirmArchive(true))}
                >
                  {archived ? <ArchiveRestore /> : <Archive />}
                  {archived ? 'Відновити з архіву' : 'Перенести в архів'}
                </DropdownMenuItem>
                {canDelete && (
                  <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
                    <Trash2 /> Видалити товар
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        }
        description={
          item.group_name || archived ? (
            <span className="flex flex-wrap gap-1.5">
              {item.group_name && <StatusPill>{item.group_name}</StatusPill>}
              {archived && <StatusPill>В архіві</StatusPill>}
            </span>
          ) : undefined
        }
      />

      {/* Паспорт товару. Пріоритети: 1) ціна останньої закупівлі за одиницю — графітова плитка;
          2) залишок — помітно, але спокійніше; 3) ціна продажу — окрема плитка; 4) вартість
          залишку — найтихіше. Ціна закупівлі — фактична з останньої закупівлі, не середня. */}
      <Section className="grid grid-cols-1 gap-3 p-3 min-[360px]:grid-cols-2 md:col-span-2 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)] md:items-stretch md:gap-4 [&>*]:min-w-0">
        <div className="grid content-between gap-1.5 rounded-lg bg-foreground px-3.5 py-3 text-primary-foreground min-[360px]:col-span-2 md:col-span-1">
          <span className="text-[13px] opacity-75">Ціна останньої закупівлі</span>
          {item.last_purchase_price === null ? (
            <span className="text-sm opacity-75">ще не було закупівель</span>
          ) : (
            <span className="flex flex-wrap items-baseline gap-x-1.5 leading-none">
              <span className="num font-display text-[28px] font-bold [overflow-wrap:anywhere] md:text-[30px]">
                {formatPriceShort(item.last_purchase_price).replace(/\s*грн$/, '')}
              </span>
              <span className="text-sm font-semibold opacity-75">грн/{unit}</span>
            </span>
          )}
        </div>

        {/* залишок і ціна продажу — однакові відкриті блоки (підпис → значення), між ними тонка лінія */}
        <div className="grid content-start gap-1.5 px-1 py-1 md:py-2">
          <span className="text-[13px] text-muted-foreground">Залишок</span>
          <span className="flex flex-wrap items-baseline gap-x-1.5 leading-none">
            <span
              className={cn(
                'num font-display text-[22px] font-semibold [overflow-wrap:anywhere] md:text-[24px]',
                restock ? 'text-ochre-ink' : 'text-foreground/85',
              )}
            >
              {formatQty(item.stock_qty)}
            </span>
            <span className="text-sm font-medium text-muted-foreground">{unit}</span>
          </span>
          {restock && (
            <span>
              <StatusPill tone="warning">Потрібно поповнити</StatusPill>
            </span>
          )}
        </div>

        <div className="grid content-start gap-1.5 border-t px-1 pt-3 min-[360px]:border-t-0 min-[360px]:border-l min-[360px]:py-1 min-[360px]:pl-4 md:py-2">
          <span className="text-[13px] text-muted-foreground">Ціна продажу</span>
          {item.default_sale_price === null ? (
            <span className="py-0.5 text-sm text-muted-foreground">не задана</span>
          ) : (
            <span className="flex flex-wrap items-baseline gap-x-1.5 leading-none">
              <span className="num font-display text-[17px] font-semibold text-foreground/85 md:text-[18px]">
                {formatPriceShort(item.default_sale_price).replace(/\s*грн$/, '')}
              </span>
              <span className="text-sm font-medium text-muted-foreground">грн/{unit}</span>
            </span>
          )}
        </div>

        {/* вартість залишку — додаткова: назва й сума поруч; телефон — під тонкою лінією,
            комп'ютер — остання колонка за тонкою лінією */}
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t px-1 pt-2.5 min-[360px]:col-span-2 md:col-span-1 md:grid md:content-start md:gap-1.5 md:border-t-0 md:border-l md:py-2 md:pl-4">
          <span className="text-xs text-muted-foreground md:text-[13px]">Вартість залишку</span>
          <span className="num text-sm font-semibold text-muted-foreground">
            {formatMoney(toKopecks(item.stock_value))}
          </span>
        </div>

        {item.notes && (
          <div className="grid gap-1 border-t px-1 pt-3 min-[360px]:col-span-2 md:col-span-4">
            <span className="text-[13px] text-muted-foreground">Нотатки</span>
            <p className="text-sm whitespace-pre-line">{item.notes}</p>
          </div>
        )}
      </Section>

      {/* Три основні дії: на телефоні — під показниками, від 768 px — у шапці праворуч; «Списати» — у меню «⋯» */}
      <div className="grid gap-1.5 md:col-start-2 md:row-start-1 md:justify-items-end md:self-end">
        <div className="grid grid-cols-3 gap-2 md:flex">
          <Button
            className="px-2 sm:px-4 max-sm:[&_svg]:hidden"
            onClick={() => setBuying(true)}
            disabled={archived}
          >
            <Truck /> Закупівля
          </Button>
          <Button
            variant="outline"
            className="px-2 sm:px-4 max-sm:[&_svg]:hidden"
            onClick={() => setUsing(true)}
            disabled={archived || zero}
          >
            <PackageMinus /> На об'єкт
          </Button>
          <Button
            variant="outline"
            className="px-2 sm:px-4 max-sm:[&_svg]:hidden"
            onClick={() => setSelling(true)}
            disabled={archived || zero}
          >
            <ShoppingCart /> Продати
          </Button>
        </div>
        {actionHint && <p className="text-xs text-muted-foreground">{actionHint}</p>}
      </div>

      <div className="grid gap-3 md:col-span-2">
        <ItemHistory
          rows={history.data ?? []}
          isPending={history.isPending}
          onOpen={(r) => (r.kind === 'sale' ? setOpenedSale(r.sale_id) : setOpened(r))}
        />
      </div>

      {zero ? (
        <ConfirmDialog
          open={confirmArchive}
          onOpenChange={setConfirmArchive}
          title={`Перенести «${item.name}» в архів?`}
          consequence="Товар зникне зі списку активних і з вибору в нових закупівлях, використаннях і продажах. Історія збережеться — відновити з архіву можна будь-коли."
          confirmLabel="В архів"
          pending={archive.isPending}
          onConfirm={() => {
            setArchived(true)
            setConfirmArchive(false)
          }}
        />
      ) : (
        <ConfirmDialog
          open={confirmArchive}
          onOpenChange={setConfirmArchive}
          title="Поки не можна перенести в архів"
          consequenceLabel="Чому:"
          consequence={`на складі ще ${formatQty(item.stock_qty)} ${unit}. В архів переносять лише товар із нульовим залишком — спершу використайте, продайте або спишіть його.`}
          confirmLabel="Списати"
          cancelLabel="Закрити"
          onConfirm={() => {
            setConfirmArchive(false)
            setAdjusting(true)
          }}
        />
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Видалити «${item.name}» назавжди?`}
        consequence="товар буде видалено без можливості відновлення. Операцій із ним немає, тож на склад і фінанси це не вплине."
        confirmLabel="Видалити назавжди"
        destructive
        pending={deleteItem.isPending}
        onConfirm={() =>
          deleteItem.mutate(item.id, {
            onSuccess: () => {
              toast.success('Товар видалено')
              setConfirmDelete(false)
              void navigate('/stock', { replace: true })
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
      <AdjustmentFormSheet
        open={adjusting}
        onOpenChange={setAdjusting}
        item={item}
        lastDate={lastDate}
      />
      <ItemFormSheet open={editing} onOpenChange={setEditing} item={item} />
      <PurchaseFormSheet
        open={buying}
        onOpenChange={setBuying}
        itemId={item.id}
        onRecordUsage={() => setUsing(true)}
      />
      <UsageFormSheet open={using} onOpenChange={setUsing} itemId={item.id} />
      <StockRecordSheet record={opened} onClose={() => setOpened(null)} />
      <SaleSheet saleId={openedSale} onClose={() => setOpenedSale(null)} />
      <SaleFormSheet open={selling} onOpenChange={setSelling} itemId={item.id} />
    </div>
  )
}
