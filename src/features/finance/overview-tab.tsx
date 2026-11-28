import { ChevronRight, Download, Info } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { Section } from '@/components/shared/blocks'
import { Money } from '@/components/shared/money'
import { ErrorState, ListSkeleton } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import {
  change,
  type DetailFilter,
  detailRows,
  type Group,
  inflowGroups,
  outflowGroups,
  overview,
  type Period,
  previousPeriod,
  purchaseGroups,
  topObjects,
} from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { errorMessage } from '@/lib/errors'
import { formatDate, todayKyiv } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useOperations, useStockNow } from './api'
import { downloadCsv, HISTORY_NOTE, reportCsv } from './csv'
import { type FinanceDetail, FinanceDetailSheet } from './operation-list'

const MARGIN_NOTE =
  "Маржинальність бізнесу = прибуток бізнесу ÷ (вартість робіт об'єктів, завершених у періоді + гроші, отримані за продажі матеріалів)."

/** Зміна відносно попереднього періоду: «+12 000 грн · +8,5 %». `goodWhenUp` — колір. */
function Delta({
  cur,
  prev,
  goodWhenUp = true,
}: {
  cur: number
  prev: number
  goodWhenUp?: boolean
}) {
  const d = change(cur, prev)
  if (d.amount === 0)
    return <span className="text-xs text-muted-foreground">як у попередньому</span>
  const good = goodWhenUp ? d.amount > 0 : d.amount < 0
  return (
    <span className={cn('text-xs font-semibold', good ? 'text-positive' : 'text-negative')}>
      <Money value={d.amount} sign="always" size="sm" className="text-xs" />
      {d.percent !== null && ` · ${d.percent > 0 ? '+' : ''}${formatPercent(d.percent)}`}
    </span>
  )
}

/** Натискний рядок «назва … сума ›» — відкриває деталі. */
function DrillRow({
  label,
  value,
  onClick,
  sign = 'auto',
  tone = 'neutral',
  strong,
  hint,
  children,
}: {
  label: ReactNode
  value: number
  onClick?: () => void
  sign?: 'auto' | 'always' | 'never'
  tone?: 'auto' | 'neutral'
  strong?: boolean
  hint?: ReactNode
  children?: ReactNode
}) {
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className={cn('block break-words', strong && 'font-semibold')}>{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
        {children}
      </span>
      <Money
        value={value}
        sign={sign}
        tone={tone}
        size={strong ? 'md' : 'sm'}
        className="shrink-0"
      />
      {onClick && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
    </>
  )
  const base = 'flex w-full items-center gap-2 py-2 text-left text-sm'
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(base, '-mx-2 rounded-md px-2 hover:bg-muted/60')}
    >
      {inner}
    </button>
  ) : (
    <div className={base}>{inner}</div>
  )
}

/** Смужка частки (0…1). */
function ShareBar({ share, className }: { share: number; className: string }) {
  return (
    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
      <span
        className={cn('block h-full rounded-full', className)}
        style={{ width: `${Math.max(2, share * 100)}%` }}
      />
    </span>
  )
}

/** Огляд фінансів за період: підсумок · гроші · склад · прибуток · найприбутковіші об'єкти. */
export function OverviewTab({ period }: { period: Period }) {
  const prev = previousPeriod(period)
  // від початку попереднього періоду до сьогодні: порівняння і склад на кінець періоду
  const ops = useOperations(prev.from, todayKyiv())
  const stock = useStockNow()
  // панель пам'ятає лише що показувати; рядки рахуються з поточних даних (оновлюються після змін)
  const [detail, setDetail] = useState<{
    title: string
    filter: DetailFilter
    description?: string
    signed?: boolean
  } | null>(null)

  if (ops.isPending || stock.isPending) return <ListSkeleton rows={4} />
  if (ops.isError)
    return <ErrorState message={errorMessage(ops.error)} onRetry={() => void ops.refetch()} />

  const all = ops.data ?? []
  const cur = overview(all, period, stock.value)
  const before = overview(all, prev, stock.value)
  const inflow = inflowGroups(all, period)
  const outflow = outflowGroups(all, period)
  const purchases = purchaseGroups(all, period)
  const top = topObjects(all, period)
  const open = (
    title: string,
    filter: DetailFilter,
    opts: { description?: string; signed?: boolean } = {},
  ) => {
    setDetail({ title, filter, ...opts })
  }
  const shown: FinanceDetail | null = detail && {
    title: detail.title,
    description: detail.description,
    signed: detail.signed,
    measure: detail.filter.measure,
    ...detailRows(all, period, detail.filter),
  }
  const openGroup = (g: Group, signed = false) => open(g.label, g.filter, { signed })
  const p = cur.profit

  return (
    <div className="grid gap-4">
      <p className="flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" />
        <span>
          {HISTORY_NOTE} Порівняння — з {formatDate(prev.from)} – {formatDate(prev.to)}.
        </span>
      </p>

      {/* Підсумок */}
      <section aria-label="Підсумок" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Прибуток бізнесу"
          onClick={() => open('Прибуток бізнесу', { measure: 'profit' }, { signed: true })}
          value={<Money value={p.business} size="lg" tone="auto" className="whitespace-normal!" />}
          delta={<Delta cur={p.business} prev={before.profit.business} />}
        />
        <KpiCard
          label="Надійшло грошей"
          onClick={() => open('Надійшло грошей', { measure: 'moneyIn' })}
          value={<Money value={cur.money.in} size="lg" className="whitespace-normal!" />}
          delta={<Delta cur={cur.money.in} prev={before.money.in} />}
        />
        <KpiCard
          label="Витрачено грошей"
          onClick={() => open('Витрачено грошей', { measure: 'moneyOut' })}
          value={<Money value={cur.money.out} size="lg" className="whitespace-normal!" />}
          delta={<Delta cur={cur.money.out} prev={before.money.out} goodWhenUp={false} />}
        />
        <KpiCard
          label="Маржинальність бізнесу"
          value={
            <span className="num font-display text-lg font-semibold">
              {formatPercent(p.marginBusiness)}
            </span>
          }
          delta={
            <span className="text-xs text-muted-foreground">
              було {formatPercent(before.profit.marginBusiness)}
            </span>
          }
        />
      </section>

      <div className="grid gap-4 md:grid-cols-2 md:items-start">
        <div className="grid gap-4">
          {/* Гроші */}
          <Section
            title="Гроші"
            trailing={<span className="text-xs text-muted-foreground">рух коштів</span>}
          >
            <p className="pb-1 text-[13px] font-semibold text-muted-foreground">Надійшло</p>
            {inflow.groups.length === 0 ? (
              <p className="pb-2 text-sm text-muted-foreground">Надходжень не було.</p>
            ) : (
              inflow.groups.map((g) => (
                <DrillRow key={g.key} label={g.label} value={g.total} onClick={() => openGroup(g)}>
                  <ShareBar share={g.share} className="bg-positive" />
                </DrillRow>
              ))
            )}
            <DrillRow label="Разом надійшло" value={cur.money.in} strong />
            <p className="border-t pt-3 pb-1 text-[13px] font-semibold text-muted-foreground">
              Куди пішли гроші
            </p>
            {outflow.groups.length === 0 ? (
              <p className="pb-2 text-sm text-muted-foreground">Витрат не було.</p>
            ) : (
              outflow.groups.map((g) => (
                <div key={g.key}>
                  <DrillRow
                    label={g.label}
                    hint={g.oneTime ? 'разова категорія' : undefined}
                    value={g.total}
                    onClick={() => openGroup(g)}
                  >
                    <ShareBar share={g.share} className="bg-ochre" />
                  </DrillRow>
                  {g.key === 'purchases' && purchases.length > 1 && (
                    <div className="mb-1 ml-3 border-l pl-3">
                      {purchases.map((pg) => (
                        <DrillRow
                          key={pg.key}
                          label={<span className="text-muted-foreground">{pg.label}</span>}
                          value={pg.total}
                          onClick={() => openGroup(pg)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            <DrillRow label="Разом витрачено" value={cur.money.out} strong />
            <div className="mt-1 border-t pt-1">
              <DrillRow
                label="Різниця"
                hint="надійшло − витрачено"
                value={cur.money.net}
                sign="always"
                tone="auto"
                strong
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Закупівля — це гроші, витрачені на склад; у прибуток вона входить лише тоді, коли
              товар використали на об'єкті або продали.
            </p>
          </Section>

          {/* Склад */}
          <Section
            title="Склад"
            trailing={<span className="text-xs text-muted-foreground">за собівартістю</span>}
          >
            <DrillRow label="На початок" value={cur.stock.start} />
            <DrillRow
              label="+ Закуплено"
              value={cur.stock.bought}
              onClick={() =>
                open('Закуплено на склад', { kinds: ['purchase'], measure: 'stockIn' })
              }
            />
            <DrillRow
              label="− Пішло на об'єкти"
              value={cur.stock.toObjects}
              onClick={() =>
                open(
                  "Пішло на об'єкти",
                  { kinds: ['usage'], measure: 'stockOutObjects' },
                  {
                    description: "Собівартість матеріалів, використаних на об'єктах.",
                  },
                )
              }
            />
            <DrillRow
              label="− Продано"
              value={cur.stock.sold}
              onClick={() =>
                open(
                  'Продано зі складу',
                  { kinds: ['sale'], measure: 'stockOutSales' },
                  {
                    description: 'Собівартість проданих товарів.',
                  },
                )
              }
            />
            <div className="border-t">
              <DrillRow label="= На кінець" value={cur.stock.end} strong />
            </div>
          </Section>
        </div>

        <div className="grid gap-4">
          {/* Прибуток */}
          <Section title="Прибуток">
            <DrillRow
              label="З робіт"
              hint={`завершені об'єкти · маржа ${formatPercent(p.marginWorks)}`}
              value={p.works}
              tone="auto"
              onClick={() =>
                open(
                  "Прибуток з робіт (завершені об'єкти)",
                  { kinds: ['completion'], measure: 'profit' },
                  { signed: true },
                )
              }
            />
            <DrillRow
              label="З продажів"
              hint={`маржа ${formatPercent(p.marginSales)}`}
              value={p.sales}
              tone="auto"
              onClick={() =>
                open(
                  'Прибуток з продажів',
                  { kinds: ['sale'], measure: 'profit' },
                  { signed: true },
                )
              }
            />
            {p.corrections !== 0 && (
              <DrillRow
                label="Виправлення завершених об'єктів"
                value={p.corrections}
                sign="always"
                tone="auto"
                onClick={() =>
                  open(
                    "Виправлення завершених об'єктів",
                    { kinds: ['correction'], measure: 'profit' },
                    {
                      signed: true,
                      description: 'Зміни сум після завершення — у місяці, коли їх зробили.',
                    },
                  )
                }
              />
            )}
            <DrillRow
              label="− Загальні витрати"
              hint="без об'єкта"
              value={p.generalExpenses}
              onClick={() =>
                open('Загальні витрати', {
                  kinds: ['expense'],
                  generalOnly: true,
                  measure: 'moneyOut',
                })
              }
            />
            <div className="border-t">
              <DrillRow
                label="= Прибуток бізнесу"
                value={p.business}
                tone="auto"
                strong
                onClick={() => open('Прибуток бізнесу', { measure: 'profit' }, { signed: true })}
              />
            </div>
            <div className="mt-2 grid gap-1 rounded-lg bg-muted/70 px-3 py-2 text-sm">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span>Маржинальність бізнесу</span>
                <span className="num font-semibold">{formatPercent(p.marginBusiness)}</span>
              </span>
              <span className="text-xs text-muted-foreground">{MARGIN_NOTE}</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Витрати й матеріали об'єктів входять у прибуток один раз — у фінальному прибутку, коли
              об'єкт завершено.
            </p>
          </Section>

          {/* Найприбутковіші об'єкти */}
          {top.length > 0 && (
            <Section title="Найприбутковіші об'єкти" flush>
              <ul className="divide-y">
                {top.map((t) => (
                  <li key={t.objectId}>
                    <Link
                      to={`/objects/${t.objectId}`}
                      className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-muted/60"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold break-words">{t.address}</span>
                        <span className="block text-xs text-muted-foreground">
                          {t.client ? `${t.client} · ` : ''}маржа {formatPercent(t.margin)}
                        </span>
                      </span>
                      <Money value={t.profit} tone="auto" size="sm" className="shrink-0" />
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Button
            variant="outline"
            onClick={() =>
              downloadCsv(
                reportCsv({
                  period,
                  prev,
                  cur,
                  before,
                  inflow: inflow.groups,
                  outflow: outflow.groups,
                  top,
                }),
              )
            }
          >
            <Download /> Звіт у CSV
          </Button>
        </div>
      </div>

      <FinanceDetailSheet detail={shown} onClose={() => setDetail(null)} />
    </div>
  )
}

function KpiCard({
  label,
  value,
  delta,
  onClick,
}: {
  label: string
  value: ReactNode
  delta: ReactNode
  onClick?: () => void
}) {
  const inner = (
    <>
      <span className="text-[13px] text-muted-foreground">{label}</span>
      {value}
      {delta}
    </>
  )
  const base = 'grid min-w-0 content-start gap-0.5 rounded-xl border bg-card p-3.5 text-left'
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
