import { BarChart3, Info } from 'lucide-react'
import { useState } from 'react'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { monthPeriod, type Op, overview, type Period, periodMonth } from '@/lib/calc/finance'
import { todayKyiv } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Panel } from './cards'
import { type MonthPoint, MonthChart } from './month-chart'
import { chartMonths, periodTitle } from './period'

/**
 * Динаміка по місяцях: надійшло / витрачено (гроші) і прибуток бізнесу — ті самі суми, що й
 * в «Огляді» за кожен місяць. Під графіком — суми вибраного місяця.
 */
export function DynamicsCard({
  ops,
  period,
  stockNow,
  onOpenMonth,
}: {
  ops: readonly Op[]
  period: Period
  stockNow: number
  onOpenMonth: (p: Period) => void
}) {
  const current = todayKyiv().slice(0, 7)
  const months = chartMonths(period)
  const points: MonthPoint[] = months.map((ym) => {
    const ov = overview(ops, monthPeriod(ym), stockNow)
    return {
      ym,
      in: ov.money.in,
      out: ov.money.out,
      profit: ov.profit.business,
      future: ym > current,
    }
  })
  const fallback = periodMonth(period) ?? [...months].reverse().find((m) => m <= current) ?? null
  const [picked, setPicked] = useState<string | null>(null)
  const selected = picked && months.includes(picked) ? picked : fallback
  const sel = points.find((p) => p.ym === selected) ?? null
  const isPeriod = selected !== null && periodMonth(period) === selected

  return (
    <Panel title="Динаміка" icon={BarChart3} subtitle="по місяцях">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px] bg-positive" /> Надійшло
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px] bg-ochre" /> Витрачено
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-foreground" /> Прибуток бізнесу
        </span>
      </div>
      <MonthChart points={points} selected={selected} onSelect={setPicked} height={220} />

      {sel && (
        <div className="mt-3 overflow-hidden rounded-xl bg-muted/55">
          <div className="flex min-h-12 flex-wrap items-center gap-2 px-3 py-2">
            <span className="text-sm font-semibold">{periodTitle(monthPeriod(sel.ym))}</span>
            {!isPeriod && (
              <Button
                variant="outline"
                size="sm"
                className="ml-auto bg-card"
                onClick={() => onOpenMonth(monthPeriod(sel.ym))}
              >
                Відкрити місяць
              </Button>
            )}
          </div>
          <dl className="grid grid-cols-3 divide-x-2 divide-card border-t-2 border-card">
            <Cell label="Надійшло" mark="bg-positive" value={sel.in} />
            <Cell label="Витрачено" mark="bg-ochre" value={sel.out} />
            <Cell label="Прибуток" mark="bg-foreground" value={sel.profit} signed />
          </dl>
        </div>
      )}

      <p className="mt-3 flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          Прибуток з робіт з'являється в місяці завершення об'єкта, тому лінія прибутку може бути
          нерівною: оплати й витрати йдуть під час робіт, а прибуток — після завершення.
        </span>
      </p>
    </Panel>
  )
}

function Cell({
  label,
  mark,
  value,
  signed,
}: {
  label: string
  mark: string
  value: number
  signed?: boolean
}) {
  return (
    <div className="grid min-w-0 gap-1 px-3 py-2.5">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className={cn('size-2 shrink-0 rounded-[2px]', mark)} aria-hidden />
        {label}
      </dt>
      <dd>
        <Money
          value={value}
          size="sm"
          sign={signed ? 'always' : 'auto'}
          tone={signed ? 'auto' : 'neutral'}
          className="whitespace-nowrap"
        />
      </dd>
    </div>
  )
}
