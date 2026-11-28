import { useQuery } from '@tanstack/react-query'
import {
  Bell,
  Building2,
  FileWarning,
  HandCoins,
  Package,
  User,
  type LucideIcon,
} from 'lucide-react'
import { Children, type ReactNode, useState } from 'react'
import { Link, useOutletContext } from 'react-router'
import { CURRENT_STAGE, type LayoutContext, QUICK_ACTIONS } from '@/app/nav'
import { ListRow, ProgressBar, RowList, Section } from '@/components/shared/blocks'
import { SearchField } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { ListSkeleton, PageHeader } from '@/components/shared/page'
import { toMicros } from '@/lib/calc/corrections'
import { change, monthPeriod, overview, previousPeriod } from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { isLowStock } from '@/lib/calc/stock'
import { todayKyiv } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { db } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { useClients } from '../clients/api'
import { useOperations, useRecentOperations } from '../finance/api'
import { OperationList } from '../finance/operation-list'
import { periodTitle } from '../finance/period'
import { useObjectSummaries } from '../objects/api'
import { useItems } from '../stock/api'

/** Активні об'єкти, де кошторис змінено після погодження (для нагадування). */
function useEstimateChangedObjects() {
  return useQuery({
    queryKey: ['finance', 'home', 'estimate-changed'],
    queryFn: async () => {
      const { data, error } = await db()
        .from('objects')
        .select('id, address, estimate_approved_at, estimate_changed_at')
        .is('archived_at', null)
        .is('completed_at', null)
        .not('estimate_approved_at', 'is', null)
      if (error) throw error
      return data.filter(
        (o) =>
          o.estimate_changed_at !== null &&
          o.estimate_approved_at !== null &&
          toMicros(o.estimate_changed_at) > toMicros(o.estimate_approved_at),
      )
    },
  })
}

/** Головна: цей місяць · активні об'єкти · нагадування · останні операції · пошук · швидкі дії. */
export function HomePage() {
  const { openQuickAction } = useOutletContext<LayoutContext>()
  const month = monthPeriod(todayKyiv().slice(0, 7))
  const prev = previousPeriod(month)
  const ops = useOperations(prev.from, month.to)
  const recent = useRecentOperations(5)
  const summaries = useObjectSummaries()
  const items = useItems()
  const estimateChanged = useEstimateChangedObjects()
  const [search, setSearch] = useState('')

  // склад на Головній не показується — вартість складу тут не потрібна
  const cur = overview(ops.data ?? [], month, 0)
  const before = overview(ops.data ?? [], prev, 0)
  const active = (summaries.data ?? []).filter((o) => !o.archived_at && !o.completed_at)
  const unpaid = (summaries.data ?? []).filter(
    (o) => o.completed_at && !o.archived_at && toKopecks(o.left_to_pay) > 0,
  )
  const low = (items.data ?? []).filter((i) => !i.archived_at && isLowStock(i))

  return (
    <div className="grid gap-5">
      <PageHeader eyebrow={periodTitle(month)} title="Головна" />

      <section aria-label="Швидкі дії" className="hidden gap-2 md:grid md:grid-cols-5">
        {QUICK_ACTIONS.map(({ key, label, icon: Icon, stage }) => (
          <button
            key={key}
            type="button"
            disabled={stage > CURRENT_STAGE}
            onClick={() => openQuickAction(key)}
            className="flex min-h-12 items-center gap-2.5 rounded-lg border bg-card px-3 py-2 text-left text-sm leading-tight font-semibold hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Icon className="size-[18px] shrink-0 text-ochre-ink" />
            <span>{label}</span>
          </button>
        ))}
      </section>

      <SearchField
        label="Пошук"
        placeholder="Клієнт, об'єкт або товар"
        value={search}
        onChange={setSearch}
      />
      {search.trim() ? (
        <SearchResults query={search} />
      ) : (
        <>
          <Section title="Цей місяць" link={{ to: '/finance', label: 'Фінанси' }}>
            {ops.isPending ? (
              <ListSkeleton rows={1} />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <MonthKpi
                  label="Прибуток бізнесу"
                  value={cur.profit.business}
                  prev={before.profit.business}
                  tone="auto"
                />
                <MonthKpi label="Надійшло" value={cur.money.in} prev={before.money.in} />
                <MonthKpi
                  label="Витрачено"
                  value={cur.money.out}
                  prev={before.money.out}
                  goodWhenUp={false}
                />
                <div className="grid content-start gap-0.5">
                  <span className="text-[13px] text-muted-foreground">Маржинальність бізнесу</span>
                  <span className="num font-display text-lg font-semibold">
                    {formatPercent(cur.profit.marginBusiness)}
                  </span>
                </div>
              </div>
            )}
          </Section>

          <div className="grid gap-5 md:grid-cols-2 md:items-start">
            <div className="grid gap-5">
              <Section
                title={`Активні об'єкти · ${active.length}`}
                link={{ to: '/objects', label: 'Усі' }}
                flush
              >
                {summaries.isPending ? (
                  <div className="p-4 pt-1">
                    <ListSkeleton rows={2} />
                  </div>
                ) : active.length === 0 ? (
                  <p className="px-4 pb-4 text-sm text-muted-foreground">
                    Активних об'єктів немає.
                  </p>
                ) : (
                  <div className="divide-y">
                    {active.slice(0, 6).map((o) => {
                      const price = o.price === null ? null : toKopecks(o.price)
                      const paid = toKopecks(o.paid)
                      return (
                        <Link
                          key={o.id}
                          to={`/objects/${o.id}`}
                          className="grid gap-1.5 px-4 py-2.5 transition-colors hover:bg-muted/60"
                        >
                          <span className="flex items-baseline gap-3">
                            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">
                              {o.address}
                            </span>
                            {o.expected_profit !== null && (
                              <Money value={toKopecks(o.expected_profit)} tone="auto" size="sm" />
                            )}
                          </span>
                          <span className="truncate text-[13px] text-muted-foreground">
                            {o.client_name}
                            {o.status_name ? ` · ${o.status_name}` : ''}
                            {price === null ? ' · вартість не вказана' : ' · очікуваний прибуток'}
                          </span>
                          {price !== null && price > 0 && (
                            <ProgressBar value={paid / price} label={`Оплачено ${o.address}`} />
                          )}
                        </Link>
                      )
                    })}
                  </div>
                )}
              </Section>

              <Reminders>
                {unpaid.map((o) => (
                  <Reminder
                    key={`u-${o.id}`}
                    icon={HandCoins}
                    to={`/objects/${o.id}?tab=payments`}
                    title={o.address ?? ''}
                    text="Об'єкт завершено, залишилось отримати"
                    trailing={
                      <Money
                        value={toKopecks(o.left_to_pay)}
                        size="sm"
                        className="text-ochre-ink"
                      />
                    }
                  />
                ))}
                {(estimateChanged.data ?? []).map((o) => (
                  <Reminder
                    key={`e-${o.id}`}
                    icon={FileWarning}
                    to={`/objects/${o.id}?tab=estimate`}
                    title={o.address}
                    text="Кошторис змінено після погодження з клієнтом"
                  />
                ))}
                {low.length > 0 && (
                  <Reminder
                    icon={Package}
                    to="/stock"
                    title={`Закінчуються товари: ${low.length}`}
                    text={low
                      .slice(0, 3)
                      .map((i) => i.name)
                      .join(', ')}
                  />
                )}
              </Reminders>
            </div>

            <Section
              title="Останні операції"
              link={{ to: '/finance?tab=operations', label: 'Усі' }}
              flush
            >
              <OperationList
                rows={recent.data ?? []}
                isPending={recent.isPending}
                empty="Операцій ще немає."
              />
            </Section>
          </div>
        </>
      )}
    </div>
  )
}

function MonthKpi({
  label,
  value,
  prev,
  tone = 'neutral',
  goodWhenUp = true,
}: {
  label: string
  value: number
  prev: number
  tone?: 'auto' | 'neutral'
  goodWhenUp?: boolean
}) {
  const d = change(value, prev)
  const good = goodWhenUp ? d.amount > 0 : d.amount < 0
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <Money value={value} size="lg" tone={tone} className="whitespace-normal!" />
      <span
        className={cn(
          'text-xs',
          d.amount === 0 ? 'text-muted-foreground' : good ? 'text-positive' : 'text-negative',
        )}
      >
        {d.amount === 0 ? (
          'як минулого місяця'
        ) : (
          <>
            <Money value={d.amount} sign="always" size="sm" className="text-xs" /> до минулого
          </>
        )}
      </span>
    </div>
  )
}

function Reminders({ children }: { children: ReactNode }) {
  const list = Children.toArray(children)
  return (
    <Section title="Нагадування" flush>
      {list.length === 0 ? (
        <p className="flex items-center gap-2 px-4 pb-4 text-sm text-muted-foreground">
          <Bell className="size-4" /> Нагадувань немає.
        </p>
      ) : (
        <div className="divide-y">{list}</div>
      )}
    </Section>
  )
}

function Reminder({
  icon,
  to,
  title,
  text,
  trailing,
}: {
  icon: LucideIcon
  to: string
  title: string
  text: string
  trailing?: ReactNode
}) {
  return <ListRow icon={icon} to={to} title={title} subtitle={text} trailing={trailing} chevron />
}

/** Пошук по клієнтах, об'єктах і товарах (за назвою, адресою, телефоном). */
function SearchResults({ query }: { query: string }) {
  const clients = useClients()
  const objects = useObjectSummaries()
  const items = useItems()
  const q = query.trim().toLowerCase()
  const hit = (...v: (string | null | undefined)[]) => v.some((x) => x?.toLowerCase().includes(q))

  const results: { key: string; icon: LucideIcon; to: string; title: string; subtitle: string }[] =
    [
      ...(objects.data ?? [])
        .filter((o) => hit(o.address, o.name, o.client_name))
        .map((o) => ({
          key: `o-${o.id}`,
          icon: Building2,
          to: `/objects/${o.id}`,
          title: o.address ?? '',
          subtitle: [
            o.client_name,
            o.archived_at ? 'в архіві' : o.completed_at ? 'завершено' : 'активний',
          ]
            .filter(Boolean)
            .join(' · '),
        })),
      ...(clients.data ?? [])
        .filter((c) => hit(c.name, c.phone, c.phone_extra))
        .map((c) => ({
          key: `c-${c.id}`,
          icon: User,
          to: `/clients/${c.id}`,
          title: c.name,
          subtitle:
            [c.phone, c.archived_at ? 'в архіві' : ''].filter(Boolean).join(' · ') || 'клієнт',
        })),
      ...(items.data ?? [])
        .filter((i) => hit(i.name, i.group_name))
        .map((i) => ({
          key: `i-${i.id}`,
          icon: Package,
          to: `/stock/items/${i.id}`,
          title: i.name,
          subtitle: i.archived_at ? 'товар · в архіві' : 'товар',
        })),
    ].slice(0, 12)

  if (results.length === 0) {
    return <p className="text-sm text-muted-foreground">Нічого не знайдено.</p>
  }
  return (
    <RowList>
      {results.map((r) => (
        <ListRow
          key={r.key}
          icon={r.icon}
          to={r.to}
          title={r.title}
          subtitle={r.subtitle}
          chevron
        />
      ))}
    </RowList>
  )
}
