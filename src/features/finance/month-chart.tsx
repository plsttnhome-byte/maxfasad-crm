import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

export type MonthPoint = { ym: string; in: number; out: number; profit: number; future: boolean }

const SHORT = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру']
/**
 * Найвужча колонка місяця, з якою стовпчики й підпис ще читаються і в них легко влучити:
 * пальцем — 44 px, мишею — 34 px (тоді на комп'ютері 12 місяців уміщаються без гортання).
 */
const minCol = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches ? 34 : 44

/** Підпис осі: «12 тис», «1,2 млн» (гривні). Лише вісь — суми показує `Money`. */
function axisLabel(kopecks: number): string {
  const h = kopecks / 100
  const a = Math.abs(h)
  const sign = h < 0 ? '−' : ''
  if (a >= 1_000_000)
    return `${sign}${(a / 1_000_000).toLocaleString('uk-UA', { maximumFractionDigits: 1 })} млн`
  if (a >= 1_000)
    return `${sign}${(a / 1_000).toLocaleString('uk-UA', { maximumFractionDigits: 0 })} тис`
  return `${sign}${Math.round(a).toLocaleString('uk-UA')}`
}

/** «Гарний» крок осі: 1, 2, 2.5, 5 × 10ⁿ. */
function niceStep(span: number, ticks: number): number {
  const raw = span / Math.max(1, ticks)
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // без ResizeObserver (старий браузер, тести) — ширина один раз
    if (typeof ResizeObserver === 'undefined') {
      setW(el.clientWidth || 320)
      return
    }
    const ro = new ResizeObserver(([e]) => setW(Math.round(e?.contentRect.width ?? 0)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/**
 * Стовпчики «надійшло» і «витрачено» та лінія прибутку бізнесу по місяцях. Одна вісь (усе в
 * гривнях). Колонка місяця — не вужча за 44 px: якщо місяців більше, ніж уміщується, графік
 * гортається всередині картки (сторінка — ні), починаючи з останніх місяців. Натиск на колонку
 * вибирає місяць — його суми показує картка під графіком.
 */
export function MonthChart({
  points,
  selected,
  onSelect,
  height,
}: {
  points: MonthPoint[]
  selected: string | null
  onSelect: (ym: string) => void
  height: number
}) {
  const [ref, width] = useWidth()
  const scroller = useRef<HTMLDivElement>(null)
  // колонка осі — за найдовшим підписом («600 тис», «−1,2 млн»): 8 px до графіка, 4 px запасу зліва
  const axisRef = useRef<SVGSVGElement>(null)
  const [labelW, setLabelW] = useState(0)
  const axisW = Math.max(48, labelW + 12)
  const plotVisible = Math.max(0, width - axisW)
  const col = Math.max(minCol(), plotVisible / Math.max(1, points.length))
  const plotW = col * points.length
  const pad = { top: 12, bottom: 28 }
  const innerH = height - pad.top - pad.bottom

  const values = points.filter((p) => !p.future).flatMap((p) => [p.in, p.out, p.profit])
  const maxV = Math.max(0, ...values)
  const minV = Math.min(0, ...values)
  const step = niceStep(maxV - minV || 100_000, 4)
  const top = Math.max(step, Math.ceil(maxV / step) * step)
  // збиток — трохи місця під нулем (до половини кроку), без зайвої цілої поділки
  const half = step / 2
  const bottom = minV < 0 ? -Math.ceil(-minV / half) * half : 0
  const ticks: number[] = []
  for (let v = 0; v <= top + 1e-6; v += step) ticks.push(v)
  for (let v = -step; v >= bottom - 1e-6; v -= step) ticks.push(v)
  const labelsKey = ticks.map(axisLabel).join('|')
  useLayoutEffect(() => {
    const texts = axisRef.current?.querySelectorAll('text') ?? []
    let max = 0
    for (const t of texts) {
      try {
        max = Math.max(max, t.getBBox().width)
      } catch {
        // без розмітки (тести) — лишається найменша ширина
      }
    }
    const next = Math.ceil(max)
    if (next !== labelW) setLabelW(next)
  }, [labelsKey, labelW, width])
  const y = (v: number) => pad.top + ((top - v) / (top - bottom)) * innerH

  const barW = Math.max(6, Math.min(26, col * 0.28))
  const cx = (i: number) => col * i + col / 2

  // показати останні місяці, якщо графік гортається
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [width, points.length])

  const bar = (x: number, v: number) => {
    const y0 = y(0)
    const y1 = y(v)
    const h = Math.abs(y1 - y0)
    if (h < 0.5) return ''
    const r = Math.min(4, h, barW / 2)
    return `M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + barW - r} Q${x + barW},${y1} ${x + barW},${y1 + r} V${y0} Z`
  }
  const past = points.map((p, i) => ({ p, i })).filter(({ p }) => !p.future)
  const line = past.map(({ p, i }, k) => `${k === 0 ? 'M' : 'L'}${cx(i)},${y(p.profit)}`).join(' ')

  return (
    <div ref={ref} className="flex w-full" style={{ height }}>
      {width > 0 && (
        <>
          <svg ref={axisRef} width={axisW} height={height} aria-hidden className="shrink-0">
            {ticks.map((t) => (
              <text
                key={t}
                x={axisW - 8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground text-[11px]"
              >
                {axisLabel(t)}
              </text>
            ))}
          </svg>
          <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
            <svg
              width={plotW}
              height={height}
              role="group"
              aria-label="Надійшло, витрачено і прибуток бізнесу по місяцях"
            >
              {ticks.map((t) => (
                <line
                  key={t}
                  x1={0}
                  x2={plotW}
                  y1={y(t)}
                  y2={y(t)}
                  className={t === 0 ? 'stroke-foreground/35' : 'stroke-border'}
                  strokeDasharray={t === 0 ? undefined : '3 4'}
                />
              ))}
              {points.map((p, i) => {
                const isSel = p.ym === selected
                return (
                  <g key={p.ym}>
                    {isSel && (
                      <rect
                        x={col * i + 3}
                        y={2}
                        width={col - 6}
                        height={height - 4}
                        rx={10}
                        className="fill-muted"
                      />
                    )}
                    <path d={bar(cx(i) - barW - 1.5, p.in)} className="fill-positive" />
                    <path d={bar(cx(i) + 1.5, p.out)} className="fill-ochre" />
                    <text
                      x={cx(i)}
                      y={height - 9}
                      textAnchor="middle"
                      className={cn(
                        'text-[12px]',
                        isSel ? 'fill-foreground font-semibold' : 'fill-muted-foreground',
                        p.future && 'opacity-50',
                      )}
                    >
                      {SHORT[Number(p.ym.slice(5, 7)) - 1]}
                      {p.ym.endsWith('-01') || i === 0 ? ` ${p.ym.slice(2, 4)}` : ''}
                    </text>
                  </g>
                )
              })}
              <path d={line} fill="none" className="stroke-foreground" strokeWidth={2} />
              {past.map(({ p, i }) => (
                <circle
                  key={p.ym}
                  cx={cx(i)}
                  cy={y(p.profit)}
                  r={p.ym === selected ? 5 : 3.5}
                  strokeWidth={2}
                  className={cn('stroke-card', p.profit < 0 ? 'fill-negative' : 'fill-foreground')}
                />
              ))}
              {points.map((p, i) => (
                <rect
                  key={`hit-${p.ym}`}
                  x={col * i}
                  y={0}
                  width={col}
                  height={height}
                  fill="transparent"
                  role="button"
                  tabIndex={p.future ? -1 : 0}
                  aria-label={`Вибрати місяць ${p.ym}`}
                  aria-pressed={p.ym === selected}
                  aria-disabled={p.future}
                  className={cn('outline-none', !p.future && 'cursor-pointer')}
                  onClick={() => !p.future && onSelect(p.ym)}
                  onKeyDown={(e) => {
                    if (!p.future && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      onSelect(p.ym)
                    }
                  }}
                />
              ))}
            </svg>
          </div>
        </>
      )}
    </div>
  )
}
