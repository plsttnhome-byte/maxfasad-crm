import { cn } from '@/lib/utils'
import { formatPercent, layerSegments, marginPercent, type LayerInput } from '@/lib/calc/layers'
import { Money } from './money'

/**
 * Фірмова смуга «Шари»: матеріали (штрихування вохрою), інші витрати, прибуток.
 * При збитку шкала = собівартість; тонка риска показує вартість робіт, частина праворуч —
 * збиток (червоне штрихування поверх витрат). Дані не масштабуються «для краси».
 */
export function LayerBar({
  className,
  size = 'md',
  ...input
}: LayerInput & { className?: string; size?: 'sm' | 'md' }) {
  const r = layerSegments(input)
  const h = size === 'sm' ? 'h-3.5' : 'h-[26px]'
  const label = describe(input, r.profit)

  return (
    <div className={cn('relative', className)} role="img" aria-label={label}>
      <div className={cn('flex gap-0.5 overflow-hidden rounded-lg bg-muted', h)}>
        {r.materialsPct > 0 && (
          <div className="bg-layer-materials" style={{ flexBasis: `${r.materialsPct}%` }} />
        )}
        {r.expensesPct > 0 && (
          <div className="bg-layer-expenses" style={{ flexBasis: `${r.expensesPct}%` }} />
        )}
        {r.profitPct > 0 && (
          <div className="bg-layer-profit" style={{ flexBasis: `${r.profitPct}%` }} />
        )}
      </div>
      {r.isLoss && r.pricePct !== null && (
        <>
          <div
            className={cn('absolute top-0 right-0 rounded-r-lg', h)}
            style={{
              width: `${r.lossPct}%`,
              background:
                'repeating-linear-gradient(135deg, color-mix(in srgb, var(--layer-loss) 85%, transparent) 0 4px, color-mix(in srgb, var(--layer-loss) 45%, transparent) 4px 8px)',
            }}
          />
          <div
            className="absolute -top-1 -bottom-1 w-0.5 rounded bg-foreground"
            style={{ left: `calc(${r.pricePct}% - 1px)` }}
          />
        </>
      )}
    </div>
  )
}

function describe({ price, materials, expenses }: LayerInput, profit: number | null) {
  const f = (v: number) => `${Math.round(v / 100)} грн`
  const base = `Матеріали ${f(materials)}, інші витрати ${f(expenses)}`
  if (price === null || profit === null) return `${base}; вартість робіт не вказана`
  return profit >= 0
    ? `${base}, прибуток ${f(profit)} з ${f(price)}`
    : `${base}; витрати перевищили вартість робіт ${f(price)} на ${f(-profit)}`
}

/** Легенда до смуги з сумами праворуч. */
export function LayerLegend({ price, materials, expenses }: LayerInput) {
  const r = layerSegments({ price, materials, expenses })
  const margin = marginPercent(r.profit, price)
  return (
    <dl className="grid gap-1.5 text-sm">
      <LegendRow swatch="bg-layer-materials" label="Матеріали зі складу" value={materials} />
      <LegendRow swatch="bg-layer-expenses" label="Інші витрати" value={expenses} />
      {r.profit !== null && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
          <span
            className={cn(
              'size-3 shrink-0 rounded-[3px]',
              r.isLoss ? 'bg-layer-loss' : 'bg-layer-profit',
            )}
          />
          <dt>{r.isLoss ? 'Збиток' : 'Прибуток'}</dt>
          <span className="text-xs font-medium text-muted-foreground">
            маржа {formatPercent(margin)}
          </span>
          <dd className="ml-auto">
            <Money value={r.profit} tone="auto" />
          </dd>
        </div>
      )}
    </dl>
  )
}

function LegendRow({ swatch, label, value }: { swatch: string; label: string; value: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className={cn('size-3 shrink-0 rounded-[3px]', swatch)} />
      <dt>{label}</dt>
      <dd className="ml-auto">
        <Money value={value} size="sm" className="font-medium" />
      </dd>
    </div>
  )
}
