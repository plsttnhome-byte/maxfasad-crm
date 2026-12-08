import { Download, Info } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'react-router'
import { ErrorState, ListSkeleton } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import {
  inflowGroups,
  monthPeriod,
  overview,
  type Period,
  spendGroups,
  topObjects,
} from '@/lib/calc/finance'
import { errorMessage } from '@/lib/errors'
import { todayKyiv } from '@/lib/format'
import { useCompletedCosts, useOperations, useStockNow } from './api'
import { downloadCsv, HISTORY_NOTE, reportCsv } from './csv'
import { makeDrill } from './drill'
import { DrillSheet, WorksSheet } from './drill-sheet'
import { DynamicsCard } from './dynamics-card'
import { MoneyCard } from './money-card'
import { chartMonths } from './period'
import { type OpenDrill, ProfitCard } from './profit-card'
import {
  type DrillSpec,
  type FinanceReturn,
  portionFor,
  readFinanceReturn,
  useForgetFinanceReturn,
  useOpenObjectFromFinance,
} from './return-state'
import { StockCard } from './stock-card'

/**
 * Огляд фінансів за період: Гроші · Прибуток · Склад · Динаміка. Усі суми — `overview()` та
 * групи з `src/lib/calc/finance.ts`; кожен рядок відкриває свою деталізацію (групи → операції).
 */
export function OverviewTab({
  period,
  onPeriodChange,
}: {
  period: Period
  onPeriodChange: (p: Period) => void
}) {
  const today = todayKyiv()
  const months = chartMonths(period)
  // від початку періоду або графіка (раніше з двох) до сьогодні: склад на кінець періоду
  const from = [period.from, monthPeriod(months[0]!).from].sort()[0]!
  const ops = useOperations(from, today)
  const stock = useStockNow()
  // повернення з картки об'єкта: те саме вікно, група й рядки, що були відкриті (З-2)
  const location = useLocation()
  const [restore, setRestore] = useState<FinanceReturn | null>(() =>
    readFinanceReturn(location.state),
  )
  const [spec, setSpec] = useState<DrillSpec | null>(() =>
    restore?.kind === 'drill' ? { filter: restore.filter, opts: restore.opts } : null,
  )
  const [works, setWorks] = useState(() => restore?.kind === 'works')
  const openObject = useOpenObjectFromFinance()
  const forgetReturn = useForgetFinanceReturn()
  // розклад закінчених об'єктів — для CSV (той самий запит, що й у картці «Прибуток»)
  const completedIds = ops.data
    ? topObjects(ops.data, period, Number.MAX_SAFE_INTEGER).map((o) => o.objectId)
    : []
  const costs = useCompletedCosts(completedIds, true)

  if (ops.isPending || stock.isPending) return <ListSkeleton rows={4} />
  if (ops.isError)
    return <ErrorState message={errorMessage(ops.error)} onRetry={() => void ops.refetch()} />

  const all = ops.data ?? []
  const cur = overview(all, period, stock.value)
  const completed = topObjects(all, period, Number.MAX_SAFE_INTEGER)
  const spend = spendGroups(all, period).groups
  const general = spend.find((g) => g.key === 'generalExpenses')
  const openDrill: OpenDrill = (filter, opts) => {
    setRestore(null)
    setSpec({ filter, opts })
  }
  const drill = spec ? makeDrill(all, period, spec.filter, spec.opts) : null

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-6 [&>section]:h-full">
        <MoneyCard ops={all} period={period} cur={cur} openDrill={openDrill} />
      </div>
      <div className="min-w-0 lg:col-span-6 [&>section]:h-full">
        <ProfitCard
          cur={cur}
          period={period}
          completed={completed}
          generalCategories={general?.categories.map((c) => c.name) ?? []}
          onWorks={() => {
            setRestore(null)
            setWorks(true)
          }}
          openDrill={openDrill}
        />
      </div>
      <div className="min-w-0 lg:col-span-5 [&>section]:h-full">
        <StockCard cur={cur} period={period} openDrill={openDrill} />
      </div>
      <div className="min-w-0 lg:col-span-7 [&>section]:h-full">
        <DynamicsCard
          ops={all}
          period={period}
          stockNow={stock.value}
          onOpenMonth={onPeriodChange}
        />
      </div>
      <div className="flex flex-wrap items-start gap-3 lg:col-span-12">
        <p className="flex min-w-0 flex-1 basis-64 gap-2 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{HISTORY_NOTE}</span>
        </p>
        <Button
          variant="outline"
          onClick={() =>
            downloadCsv(
              reportCsv({
                period,
                cur,
                inflow: inflowGroups(all, period).groups,
                spend,
                top: completed,
                costs: costs.data,
              }),
            )
          }
        >
          <Download /> Звіт у CSV
        </Button>
      </div>

      <DrillSheet
        drill={drill}
        restore={restore?.kind === 'drill' ? restore : null}
        onClose={() => {
          setRestore(null)
          setSpec(null)
          forgetReturn()
        }}
        onOpenObject={(o, groupKey, index, shown) =>
          spec &&
          void openObject(o.objectId ?? '', {
            kind: 'drill',
            ...spec,
            groupKey,
            count: Math.max(portionFor(index), portionFor(shown - 1)),
            focus: `${o.kind}:${o.id}`,
          })
        }
      />
      <WorksSheet
        objects={completed}
        total={cur.profit.works}
        open={works}
        restore={restore?.kind === 'works' ? restore : null}
        onClose={() => {
          setRestore(null)
          setWorks(false)
          forgetReturn()
        }}
        onOpenObject={(o, index, shown) =>
          void openObject(o.objectId, {
            kind: 'works',
            count: Math.max(portionFor(index), portionFor(shown - 1)),
            focus: o.objectId,
          })
        }
      />
    </div>
  )
}
