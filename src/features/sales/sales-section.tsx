import { Plus, ShoppingCart } from 'lucide-react'
import { useState } from 'react'
import { StatusPill } from '@/components/shared/blocks'
import { SearchField } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { EmptyState, ErrorState, ListSkeleton } from '@/components/shared/page'
import { type Column, ResponsiveTable } from '@/components/shared/responsive-table'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatQty } from '@/lib/format'
import { type Sale, saleBuyer, saleItemsSummary, saleTotals, useClientSales, useSales } from './api'
import { SaleFormSheet } from './sale-form'
import { SaleSheet } from './sale-sheet'

/** Список продажів: таблиця на комп'ютері, картки на телефоні; скасовані — за перемикачем. */
function SalesList({
  query,
  empty,
  hideBuyer,
}: {
  query: {
    data?: Sale[]
    isPending: boolean
    isError: boolean
    error: unknown
    refetch: () => unknown
  }
  empty: string
  hideBuyer?: boolean
}) {
  const [opened, setOpened] = useState<string | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const [search, setSearch] = useState('')

  const all = query.data ?? []
  const q = search.trim().toLowerCase()
  const found = all.filter(
    (s) =>
      !q ||
      [saleBuyer(s), saleItemsSummary(s, formatQty), s.comment].some((t) =>
        t.toLowerCase().includes(q),
      ),
  )
  const cancelledCount = found.filter((s) => s.cancelled_at).length
  const visible = showCancelled ? found : found.filter((s) => !s.cancelled_at)

  const columns: Column<Sale>[] = [
    { key: 'date', header: 'Дата', cell: (s) => formatDate(s.date) },
    ...(hideBuyer ? [] : [{ key: 'buyer', header: 'Покупець', cell: (s: Sale) => saleBuyer(s) }]),
    {
      key: 'items',
      header: 'Товари',
      cell: (s) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="[overflow-wrap:anywhere]">{saleItemsSummary(s, formatQty)}</span>
          {s.cancelled_at && <StatusPill tone="muted">Скасовано</StatusPill>}
        </span>
      ),
    },
    {
      key: 'received',
      header: 'Отримано',
      align: 'right',
      cell: (s) => (
        <Money
          value={saleTotals(s).received}
          size="sm"
          className={s.cancelled_at ? 'text-muted-foreground line-through' : undefined}
        />
      ),
    },
    {
      key: 'profit',
      header: 'Прибуток',
      align: 'right',
      cell: (s) =>
        s.cancelled_at ? '—' : <Money value={saleTotals(s).profit} size="sm" tone="auto" />,
    },
  ]

  return (
    <div className="grid gap-3">
      {all.length > 3 && (
        <SearchField
          label="Пошук продажів"
          placeholder="Покупець або товар"
          value={search}
          onChange={setSearch}
        />
      )}
      {query.isPending && <ListSkeleton rows={2} />}
      {query.isError && (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      )}
      {!query.isPending &&
        !query.isError &&
        (visible.length > 0 ? (
          <ResponsiveTable
            label="Продажі"
            rows={visible}
            columns={columns}
            rowKey={(s) => s.id}
            onRowClick={(s) => setOpened(s.id)}
            card={(s) => {
              const t = saleTotals(s)
              // Без обрізання: покупець і товари переносяться, сума — праворуч у першому рядку
              return (
                <button
                  type="button"
                  onClick={() => setOpened(s.id)}
                  className="flex w-full min-w-0 gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
                    <ShoppingCart className="size-5" />
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    {/* Ім'я не ламається: якщо разом із сумою не вміщається — сума переходить
                        на наступний рядок і вирівнюється праворуч (шрифт не зменшуємо) */}
                    <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                      <span className="min-w-0 text-[15px] font-semibold break-words">
                        {hideBuyer ? formatDate(s.date) : saleBuyer(s)}
                      </span>
                      <Money
                        value={t.received}
                        size="sm"
                        className={
                          s.cancelled_at
                            ? 'ml-auto shrink-0 text-muted-foreground line-through'
                            : 'ml-auto shrink-0'
                        }
                      />
                    </span>
                    <span className="text-[13px] break-words text-muted-foreground">
                      {[hideBuyer ? '' : formatDate(s.date), saleItemsSummary(s, formatQty)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {s.cancelled_at ? (
                      <StatusPill tone="muted">Скасовано</StatusPill>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        прибуток{' '}
                        <Money value={t.profit} size="sm" tone="auto" className="text-xs" />
                      </span>
                    )}
                  </span>
                </button>
              )
            }}
          />
        ) : (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            {search ? 'Нічого не знайдено.' : empty}
          </p>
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
      <SaleSheet saleId={opened} onClose={() => setOpened(null)} />
    </div>
  )
}

/** Тимчасовий блок «Продажі» у Фінансах (до «Операцій» етапу 8). */
export function SalesSection() {
  const sales = useSales()
  const [adding, setAdding] = useState(false)
  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">Продажі</h2>
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
          <Plus /> Продаж
        </Button>
      </div>
      {sales.isSuccess && (sales.data?.length ?? 0) === 0 ? (
        <EmptyState icon={ShoppingCart} title="Продажів ще немає">
          Продаж товарів зі складу — лише оплачений. «Фактично отримано» можна зменшити (знижка).
        </EmptyState>
      ) : (
        <SalesList query={sales} empty="Продажів ще немає." />
      )}
      <SaleFormSheet open={adding} onOpenChange={setAdding} />
    </section>
  )
}

/** Продажі клієнта (картка клієнта). */
export function ClientSalesSection({ clientId }: { clientId: string }) {
  const sales = useClientSales(clientId)
  const [adding, setAdding] = useState(false)
  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-muted-foreground">Продажі</h2>
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
          <Plus /> Продаж
        </Button>
      </div>
      <SalesList query={sales} empty="Цьому клієнту ще нічого не продавали." hideBuyer />
      <SaleFormSheet open={adding} onOpenChange={setAdding} clientId={clientId} />
    </section>
  )
}
