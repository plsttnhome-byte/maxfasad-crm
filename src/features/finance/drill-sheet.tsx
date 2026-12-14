import {
  Building2,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  type LucideIcon,
  Package,
  Receipt,
  ShoppingCart,
  Truck,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { DetailSheet } from '@/components/shared/detail-sheet'
import { Money, RoundingNote } from '@/components/shared/money'
import { ListSkeleton } from '@/components/shared/page'
import { PagedRows } from '@/components/shared/paged-history'
import { type Op, type TopObject } from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { backState } from '@/lib/back'
import { formatCount, formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useCompletedCosts } from './api'
import { IconChip } from './cards'
import type { Drill, DrillGroup } from './drill'
import { OperationList } from './operation-list'
import { scrollToFocus } from './return-state'

const RECORDS = { one: 'запис', few: 'записи', many: 'записів' }

/** Після повернення з картки об'єкта — один раз прокрутити до рядка, на якому натиснули. */
function ScrollToFocus({ focus }: { focus: string }) {
  useEffect(() => scrollToFocus(focus), [focus])
  return null
}

/** Значок групи: об'єкт, товар, категорія або вид операції. */
function groupIcon(drill: Drill, g: DrillGroup): LucideIcon {
  if (drill.by === 'object') return Building2
  if (drill.by === 'item') return Package
  if (drill.by === 'category') return Receipt
  if (g.key === 'payment') return HandCoins
  if (g.key === 'sale') return ShoppingCart
  if (g.key === 'purchase') return Truck
  return Receipt
}

/**
 * Деталізація суми звіту: загальна сума → групи (об'єкти, товари, категорії) → операції
 * порціями по 10. Угорі видно, де ви: «Витрачено › Закупівлі матеріалів» і кнопка назад.
 */
export function DrillSheet({
  drill,
  onClose,
  restore,
  onOpenObject,
}: {
  drill: Drill | null
  onClose: () => void
  /** Повернення з картки об'єкта: та сама група, рядки до натиснутого, прокрутка до нього. */
  restore?: { groupKey: string | null; count: number; focus: string } | null
  /** Перехід у картку об'єкта (завершення / виправлення): група, номер рядка, скільки показано. */
  onOpenObject?: (o: Op, groupKey: string | null, index: number, shown: number) => void
}) {
  const [groupKey, setGroupKey] = useState<string | null>(() => restore?.groupKey ?? null)
  const [forTitle, setForTitle] = useState<string | null>(() => drill?.title ?? null)
  // нова деталізація — знову з рівня груп
  if ((drill?.title ?? null) !== forTitle) {
    setForTitle(drill?.title ?? null)
    setGroupKey(null)
  }
  const group: DrillGroup | null =
    (groupKey !== null && drill?.groups?.find((g) => g.key === groupKey)) || null
  const sign = drill?.signed ? 'always' : 'never'
  const tone = drill?.signed ? 'auto' : 'neutral'
  const total = group ? group.total : (drill?.total ?? 0)
  const rows = group ? group.rows : (drill?.rows ?? [])

  return (
    <DetailSheet
      open={Boolean(drill)}
      onOpenChange={(o) => !o && onClose()}
      title={group ? group.label : (drill?.title ?? '')}
      description={
        group ? (
          <button
            type="button"
            onClick={() => setGroupKey(null)}
            className="-ml-0.5 inline-flex min-h-8 items-center gap-1 rounded-full bg-muted py-1 pr-3 pl-1.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-input/70"
          >
            <ChevronLeft className="size-4" /> {drill?.title}
          </button>
        ) : (
          drill?.hint
        )
      }
      total={
        drill && (
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-muted/55 px-3 py-2.5">
            <span className="text-[13px] text-muted-foreground">
              {group || !drill.groups
                ? `Разом · ${formatCount(rows.length, RECORDS)}`
                : `Разом · ${formatCount(drill.groups.length, { one: 'група', few: 'групи', many: 'груп' })}`}
            </span>
            <Money value={total} size="lg" sign={sign} tone={tone} />
          </div>
        )
      }
    >
      {drill &&
        (drill.groups && !group ? (
          <>
            <p className="px-5 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Групи
            </p>
            <ul className="divide-y">
              {drill.groups.map((g) => (
                <li key={g.key}>
                  <button
                    type="button"
                    onClick={() => setGroupKey(g.key)}
                    className="flex min-h-16 w-full items-center gap-3 px-5 py-3 text-left transition-colors outline-none hover:bg-muted focus-visible:bg-muted active:bg-input/60"
                  >
                    <IconChip icon={groupIcon(drill, g)} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] leading-snug font-semibold break-words">
                        {g.label}
                      </span>
                      <span className="block text-[13px] text-muted-foreground">
                        {formatCount(g.rows.length, RECORDS)}
                        {drill.total !== 0 &&
                          !drill.noShares &&
                          ` · ${formatPercent(Math.round((g.total / drill.total) * 1000) / 10)}`}
                      </span>
                    </span>
                    <Money value={g.total} size="sm" sign={sign} tone={tone} className="shrink-0" />
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="px-5 pt-2">
              <RoundingNote parts={drill.groups.map((g) => g.total)} total={drill.total} />
            </div>
          </>
        ) : (
          <PagedRows
            rows={rows}
            resetKey={`${drill.title}:${group?.key ?? ''}`}
            inset
            initialCount={restore?.count}
            empty={<p className="px-5 py-4 text-sm text-muted-foreground">Операцій немає.</p>}
          >
            {(list) => (
              <>
                {restore && <ScrollToFocus focus={restore.focus} />}
                <OperationList
                  rows={list}
                  measure={drill.measure}
                  empty=""
                  onOpenObject={
                    onOpenObject &&
                    ((o) => onOpenObject(o, group?.key ?? null, rows.indexOf(o), list.length))
                  }
                />
              </>
            )}
          </PagedRows>
        ))}
    </DetailSheet>
  )
}

/**
 * «Закінчені об'єкти»: завершені в періоді об'єкти від найбільшого прибутку до найменшого
 * (збиткові — червоні), у кожного ціна → матеріали → витрати → прибуток і маржа.
 */
export function WorksSheet({
  objects,
  total,
  open,
  onClose,
  restore,
  onOpenObject,
}: {
  objects: TopObject[]
  total: number
  open: boolean
  onClose: () => void
  /** Повернення з картки об'єкта: рядки до натиснутого й прокрутка до нього. */
  restore?: { count: number; focus: string } | null
  /** Перехід у картку об'єкта зі збереженням місця (номер рядка від 0, скільки показано). */
  onOpenObject?: (o: TopObject, index: number, shown: number) => void
}) {
  const costs = useCompletedCosts(
    objects.map((o) => o.objectId),
    open,
  )
  // «Фінанси» в картці об'єкта ведуть сюди ж, з тим самим періодом в адресі
  const { pathname, search } = useLocation()
  return (
    <DetailSheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Закінчені об'єкти"
      description="Прибуток об'єкта рахується в місяці, коли його завершили."
      total={
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-muted/55 px-3 py-2.5">
          <span className="text-[13px] text-muted-foreground">
            Разом ·{' '}
            {formatCount(objects.length, { one: "об'єкт", few: "об'єкти", many: "об'єктів" })}
          </span>
          <Money value={total} size="lg" sign="always" tone="auto" />
        </div>
      }
    >
      {objects.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">
          У цьому періоді завершених об'єктів немає.
        </p>
      ) : costs.isPending && costs.fetchStatus !== 'idle' ? (
        <div className="p-5">
          <ListSkeleton rows={3} />
        </div>
      ) : (
        <PagedRows rows={objects} resetKey="works" inset initialCount={restore?.count}>
          {(list) => (
            <ul className="divide-y">
              {restore && <ScrollToFocus focus={restore.focus} />}
              {list.map((o) => {
                const c = costs.data?.get(o.objectId)
                const loss = o.profit < 0
                return (
                  <li key={o.objectId}>
                    <Link
                      to={`/objects/${o.objectId}`}
                      state={backState('Фінанси', pathname + search)}
                      data-focus={o.objectId}
                      onClick={(e) => {
                        // Ctrl/Cmd-клік чи середня кнопка — нова вкладка, як звичайне посилання
                        if (!onOpenObject || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
                          return
                        if (e.button !== 0) return
                        e.preventDefault()
                        onOpenObject(o, objects.indexOf(o), list.length)
                      }}
                      className={cn(
                        'block border-l-4 px-5 py-3 hover:bg-muted/60',
                        loss ? 'border-l-negative bg-negative-soft/40' : 'border-l-transparent',
                      )}
                    >
                      <span className="flex items-start gap-3">
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-semibold break-words">
                            {o.address}
                          </span>
                          {o.client && (
                            <span className="block text-[13px] text-muted-foreground">
                              {o.client}
                            </span>
                          )}
                        </span>
                        <span className="grid shrink-0 justify-items-end">
                          <Money value={o.profit} size="sm" sign="always" tone="auto" />
                          <span
                            className={cn(
                              'text-xs font-semibold',
                              loss ? 'text-negative' : 'text-muted-foreground',
                            )}
                          >
                            {loss ? 'збиток · ' : ''}маржа {formatPercent(o.margin)}
                          </span>
                        </span>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      </span>
                      <span className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs">
                        <CostCell label="Ціна" value={o.price} />
                        <CostCell label="Матеріали" value={c?.materials ?? null} minus />
                        <CostCell label="Витрати" value={c?.expenses ?? null} minus />
                      </span>
                      {c !== undefined && c.markup !== 0 && (
                        <span className="mt-1 block text-xs text-muted-foreground">
                          Заробіток на матеріалах {formatMoney(c.markup)} — уже в прибутку
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </PagedRows>
      )}
    </DetailSheet>
  )
}

function CostCell({
  label,
  value,
  minus,
}: {
  label: string
  value: number | null
  minus?: boolean
}) {
  return (
    <span className="grid min-w-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="num font-semibold">
        {value === null ? '—' : `${minus && value !== 0 ? '−' : ''}${formatMoney(value)}`}
      </span>
    </span>
  )
}
