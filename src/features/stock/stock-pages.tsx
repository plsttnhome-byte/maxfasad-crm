import {
  Archive,
  ArchiveRestore,
  ArrowDownLeft,
  ArrowUpRight,
  ShoppingCart,
  CircleCheck,
  Package,
  PackageMinus,
  Pencil,
  Plus,
  TriangleAlert,
  Truck,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Kpi, ListRow, Section, StatusPill } from '@/components/shared/blocks'
import { SearchField, Segmented } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { type Column, ResponsiveTable } from '@/components/shared/responsive-table'
import { Button } from '@/components/ui/button'
import type { LayoutContext } from '@/app/nav'
import { isLowStock, replenishQty } from '@/lib/calc/stock'
import { errorMessage } from '@/lib/errors'
import { formatCount, formatDate, formatPrice, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import {
  type Item,
  type StockRow,
  itemGroups,
  useItems,
  useSetItemArchived,
  useStockHistory,
} from './api'
import { ItemFormSheet } from './item-form'
import { PurchaseFormSheet } from './purchase-form'
import { StockRecordSheet } from './record-sheet'
import { SaleFormSheet } from '../sales/sale-form'
import { SaleSheet } from '../sales/sale-sheet'
import { UsageFormSheet } from './usage-form'

type Tab = 'items' | 'purchases' | 'history'
const TABS: { value: Tab; label: string }[] = [
  { value: 'items', label: 'Товари' },
  { value: 'purchases', label: 'Закупівлі' },
  { value: 'history', label: 'Історія' },
]

export function StockPage() {
  const [params, setParams] = useSearchParams()
  const { openQuickAction } = useOutletContext<LayoutContext>()
  const tab = (TABS.find((t) => t.value === params.get('tab'))?.value ?? 'items') as Tab
  const [creating, setCreating] = useState(false)

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Склад"
        actions={
          <>
            <Button variant="outline" onClick={() => setCreating(true)}>
              <Plus /> Товар
            </Button>
            <Button variant="accent" onClick={() => openQuickAction('purchase')}>
              <Truck /> Закупівля
            </Button>
          </>
        }
      />
      <Segmented
        label="Розділи складу"
        value={tab}
        onChange={(t) => setParams(t === 'items' ? {} : { tab: t }, { replace: true })}
        options={TABS}
      />
      {tab === 'items' && <ItemsTab />}
      {tab === 'purchases' && <MovementsTab kind="purchase" />}
      {tab === 'history' && <MovementsTab />}
      <ItemFormSheet open={creating} onOpenChange={setCreating} />
    </div>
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
            <TriangleAlert className="size-4 text-ochre-ink" aria-label="Нижче мінімуму" />
          )}
          {formatQty(i.stock_qty)} {i.unit?.name}
        </span>
      ),
    },
    {
      key: 'avg',
      header: 'Собівартість од.',
      align: 'right',
      cell: (i) => (i.avg_cost === null ? '—' : formatPrice(i.avg_cost)),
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
      {/* Телефон: показники один під одним (сума — на всю ширину); від 1024 px — дві колонки (на планшеті з бічним меню колонки завузькі) */}
      <Section>
        <div className="grid gap-3 lg:grid-cols-2 lg:gap-6">
          <Kpi
            className="min-w-0"
            label="Вартість складу"
            value={
              <Money
                value={stockValue}
                size="xl"
                className="text-[24px] [overflow-wrap:anywhere] whitespace-normal!"
              />
            }
            hint="за собівартістю"
          />
          <ReplenishKpi count={low.length} onShow={showReplenish} />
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
                title={i.name}
                subtitle={[
                  `${formatQty(i.stock_qty)} ${i.unit?.name ?? ''}`,
                  i.avg_cost !== null ? `${formatPrice(i.avg_cost)}/од.` : '',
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
              'Додайте товар або одразу закупівлю — товар можна створити прямо з форми.'}
          </EmptyState>
        ))}
    </div>
  )
}

const ITEM_FORMS = { one: 'товар', few: 'товари', many: 'товарів' }

/** Показник «Потрібно поповнити»: кількість різних товарів нижче мінімуму; натискання — список. */
function ReplenishKpi({ count, onShow }: { count: number; onShow: () => void }) {
  const layout =
    'flex min-w-0 items-center justify-between gap-3 border-t pt-3 text-left lg:grid lg:content-start lg:justify-start lg:gap-0.5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6'
  if (count === 0) {
    return (
      <div className={layout}>
        <span className="grid min-w-0 gap-0.5 lg:contents">
          <span className="text-[13px] text-muted-foreground lg:order-1">Потрібно поповнити</span>
          <span className="text-xs text-muted-foreground lg:order-3">
            немає товарів нижче мінімального залишку
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-positive lg:order-2">
          <CircleCheck className="size-5" /> Усі товари в нормі
        </span>
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={onShow}
      className={`${layout} rounded-lg transition-colors hover:bg-muted/60 lg:rounded-none lg:hover:bg-transparent`}
    >
      <span className="grid min-w-0 gap-0.5 lg:contents">
        <span className="text-[13px] text-muted-foreground lg:order-1">Потрібно поповнити</span>
        <span className="text-xs text-muted-foreground lg:order-3">
          нижче мінімального залишку ·{' '}
          <span className="font-semibold text-foreground underline underline-offset-2">
            показати
          </span>
        </span>
      </span>
      <span className="num inline-flex shrink-0 items-center gap-1.5 font-display text-2xl leading-tight font-semibold text-ochre-ink md:text-[30px] lg:order-2">
        <TriangleAlert className="size-5 shrink-0" />
        {formatCount(count, ITEM_FORMS)}
      </span>
    </button>
  )
}

/** Список «Потрібно поповнити»: залишок, мінімум і скільки докупити до мінімуму. */
function ReplenishList({ items }: { items: Item[] }) {
  const navigate = useNavigate()
  if (items.length === 0) {
    return (
      <EmptyState icon={CircleCheck} title="Усі товари в нормі">
        Жоден товар не нижче свого мінімального залишку.
      </EmptyState>
    )
  }
  const qty = (v: number | null) => <span className="num font-semibold">{formatQty(v)}</span>
  const columns: Column<Item>[] = [
    {
      key: 'name',
      header: 'Товар',
      cell: (i) => (
        <span className="grid">
          <span className="font-semibold [overflow-wrap:anywhere]">{i.name}</span>
          <span className="text-xs text-muted-foreground">{i.unit?.name}</span>
        </span>
      ),
    },
    {
      key: 'qty',
      header: 'Залишок',
      align: 'right',
      cell: (i) =>
        Number(i.stock_qty) === 0 ? (
          <StatusPill tone="warning">Немає на складі</StatusPill>
        ) : (
          qty(i.stock_qty)
        ),
    },
    { key: 'min', header: 'Мінімум', align: 'right', cell: (i) => qty(i.min_stock) },
    {
      key: 'buy',
      header: 'Докупити',
      align: 'right',
      cell: (i) => (
        <span className="num font-semibold text-ochre-ink">{formatQty(replenishQty(i))}</span>
      ),
    },
  ]
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">
        {formatCount(items.length, ITEM_FORMS)} нижче мінімального залишку. «Докупити» — скільки
        бракує до мінімуму.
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
            className="grid min-w-0 gap-1.5 px-4 py-3 transition-colors hover:bg-muted/60"
          >
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{i.name}</span>
              <span className="text-[13px] text-muted-foreground">· {i.unit?.name}</span>
              {Number(i.stock_qty) === 0 && <StatusPill tone="warning">Немає на складі</StatusPill>}
            </span>
            <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
              <span>
                залишок{' '}
                <span className="num font-semibold text-foreground">{formatQty(i.stock_qty)}</span>
              </span>
              <span>
                мінімум{' '}
                <span className="num font-semibold text-foreground">{formatQty(i.min_stock)}</span>
              </span>
              <span>
                докупити{' '}
                <span className="num font-semibold text-ochre-ink">
                  {formatQty(replenishQty(i))}
                </span>
              </span>
            </span>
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
  const qty = `${isPurchase ? '+' : '−'}${formatQty(r.qty)} ${r.unit_name ?? ''}`
  const where = isSale ? `продаж · ${r.buyer ?? 'роздріб'}` : r.object_address
  return (
    <ListRow
      icon={isPurchase ? ArrowDownLeft : isSale ? ShoppingCart : ArrowUpRight}
      onClick={onOpen}
      title={
        <span className="flex flex-wrap items-center gap-x-2">
          {showItem ? r.item_name : isPurchase ? 'Закупівля' : where}
          {r.cancelled_at && <StatusPill tone="muted">Скасовано</StatusPill>}
        </span>
      }
      subtitle={[
        formatDate(r.date ?? ''),
        isPurchase
          ? `${formatPrice(r.unit_cost)}/од.`
          : showItem
            ? where
            : isSale
              ? 'собівартість'
              : "на об'єкт",
        r.comment,
      ]
        .filter(Boolean)
        .join(' · ')}
      trailing={
        <span className={r.cancelled_at ? 'grid text-muted-foreground line-through' : 'grid'}>
          <span className={isPurchase ? 'num font-semibold text-positive' : 'num font-semibold'}>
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

/** Закупівлі або вся історія руху (з фільтром напрямку); скасовані — за перемикачем. */
function MovementsTab({ kind }: { kind?: 'purchase' }) {
  const history = useStockHistory()
  const [direction, setDirection] = useState<'all' | 'purchase' | 'usage' | 'sale'>(kind ?? 'all')
  const [openedSale, setOpenedSale] = useState<string | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const [opened, setOpened] = useState<StockRow | null>(null)
  const [query, setQuery] = useState('')

  const all = history.data ?? []
  const byKind = all.filter((r) => direction === 'all' || r.kind === direction)
  const q = query.trim().toLowerCase()
  const searched = byKind.filter(
    (r) =>
      !q ||
      [r.item_name, r.object_address, r.comment].some((s) => (s ?? '').toLowerCase().includes(q)),
  )
  const cancelledCount = searched.filter((r) => r.cancelled_at).length
  const visible = showCancelled ? searched : searched.filter((r) => !r.cancelled_at)

  return (
    <div className="grid gap-4">
      <SearchField
        label="Пошук руху"
        placeholder="Товар, об'єкт або коментар"
        value={query}
        onChange={setQuery}
      />
      {!kind && (
        <Segmented
          label="Напрямок"
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'all', label: 'Усі' },
            { value: 'purchase', label: 'Надходження' },
            { value: 'usage', label: "На об'єкти" },
            { value: 'sale', label: 'Продажі' },
          ]}
        />
      )}
      {history.isPending && <ListSkeleton />}
      {history.isError && (
        <ErrorState message={errorMessage(history.error)} onRetry={() => void history.refetch()} />
      )}
      {history.isSuccess &&
        (visible.length > 0 ? (
          <div className="min-w-0 divide-y overflow-hidden rounded-xl border bg-card">
            {visible.map((r) => (
              <MovementRow
                key={`${r.kind}-${r.id}`}
                r={r}
                onOpen={() => (r.kind === 'sale' ? setOpenedSale(r.sale_id) : setOpened(r))}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={kind ? Truck : Package}
            title={kind ? 'Закупівель ще немає' : 'Руху ще немає'}
          />
        ))}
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
      <StockRecordSheet record={opened} onClose={() => setOpened(null)} />
      <SaleSheet saleId={openedSale} onClose={() => setOpenedSale(null)} />
    </div>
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
  const [showCancelled, setShowCancelled] = useState(false)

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
  const rows = history.data ?? []
  const cancelledCount = rows.filter((r) => r.cancelled_at).length
  const visible = showCancelled ? rows : rows.filter((r) => !r.cancelled_at)
  const zero = Number(item.stock_qty) === 0

  return (
    <div className="grid gap-4">
      <PageHeader
        title={item.name}
        eyebrow={['Товар', item.group_name, archived ? 'в архіві' : ''].filter(Boolean).join(' · ')}
        back={{ to: '/stock', label: 'Склад' }}
        actions={
          <Button
            variant="outline"
            size="icon"
            aria-label="Змінити товар"
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 md:items-start">
        <Section>
          {/* Дуже вузький екран — одна колонка; великі числа переносяться перед «грн» / одиницею */}
          <div className="grid grid-cols-1 gap-x-3 gap-y-4 min-[360px]:grid-cols-2 [&>*]:min-w-0">
            <Kpi
              label="Залишок"
              value={
                <span className="font-display text-[28px] leading-tight font-semibold [overflow-wrap:anywhere]">
                  {formatQty(item.stock_qty)} <span className="text-base">{unit}</span>
                </span>
              }
              hint={
                isLowStock(item) ? (
                  <StatusPill tone="warning">Потрібно поповнити</StatusPill>
                ) : undefined
              }
            />
            <Kpi
              label="Вартість"
              value={
                <Money
                  value={toKopecks(item.stock_value)}
                  size="lg"
                  className="[overflow-wrap:anywhere] whitespace-normal!"
                />
              }
            />
            <Kpi
              label="Собівартість од."
              value={
                <span className="num font-semibold [overflow-wrap:anywhere] whitespace-normal!">
                  {item.avg_cost === null ? '—' : formatPrice(item.avg_cost)}
                </span>
              }
              hint={
                zero && item.avg_cost !== null ? 'остання відома' : 'скільки товар коштував вам'
              }
            />
            <Kpi
              label="Остання ціна закупівлі"
              value={
                <span className="num font-semibold [overflow-wrap:anywhere] whitespace-normal!">
                  {item.last_purchase_price === null ? '—' : formatPrice(item.last_purchase_price)}
                </span>
              }
            />
            <Kpi
              label="Мінімум"
              value={
                <span className="num font-semibold [overflow-wrap:anywhere] whitespace-normal!">
                  {item.min_stock === null ? '—' : `${formatQty(item.min_stock)} ${unit}`}
                </span>
              }
            />
            <Kpi
              label="Ціна продажу"
              value={
                <span className="num font-semibold [overflow-wrap:anywhere] whitespace-normal!">
                  {item.default_sale_price === null ? '—' : formatPrice(item.default_sale_price)}
                </span>
              }
            />
          </div>
          {item.notes && <p className="mt-4 text-sm whitespace-pre-line">{item.notes}</p>}
        </Section>

        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-2">
            <Button size="lg" onClick={() => setBuying(true)} disabled={archived}>
              <Truck /> Закупівля
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => setUsing(true)}
              disabled={archived || zero}
            >
              <PackageMinus /> На об'єкт
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="col-span-2"
              onClick={() => setSelling(true)}
              disabled={archived || zero}
            >
              <ShoppingCart /> Продати
            </Button>
          </div>
          {archived ? (
            <p className="text-xs text-muted-foreground">
              Товар в архіві: нових закупівель, використань і продажів немає.
            </p>
          ) : zero ? (
            <p className="text-xs text-muted-foreground">На складі 0 — спершу додайте закупівлю.</p>
          ) : null}
          <Button
            variant="outline"
            size="lg"
            disabled={archive.isPending}
            onClick={() =>
              archive.mutate(
                { id: item.id, archived: !archived },
                {
                  onSuccess: () =>
                    toast.success(
                      archived ? 'Товар повернуто з архіву' : 'Товар перенесено в архів',
                    ),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            {archived ? <ArchiveRestore /> : <Archive />}
            {archived ? 'Повернути з архіву' : 'В архів'}
          </Button>
        </div>
      </div>

      <Section title="Історія руху" flush>
        {history.isPending ? (
          <div className="p-4 pt-1">
            <ListSkeleton rows={2} />
          </div>
        ) : visible.length > 0 ? (
          <div className="divide-y">
            {visible.map((r) => (
              <MovementRow
                key={`${r.kind}-${r.id}`}
                r={r}
                showItem={false}
                onOpen={() => (r.kind === 'sale' ? setOpenedSale(r.sale_id) : setOpened(r))}
              />
            ))}
          </div>
        ) : (
          <p className="px-4 pb-4 text-sm text-muted-foreground">Руху ще немає.</p>
        )}
        {cancelledCount > 0 && (
          <div className="border-t px-4 py-2">
            <Button variant="ghost" size="sm" onClick={() => setShowCancelled((v) => !v)}>
              {showCancelled ? 'Сховати скасовані' : `Показати скасовані (${cancelledCount})`}
            </Button>
          </div>
        )}
      </Section>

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
