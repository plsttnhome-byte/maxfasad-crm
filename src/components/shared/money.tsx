import { cn } from '@/lib/utils'
import { formatSignedMoney, hasRoundingGap } from '@/lib/format'

type Tone = 'auto' | 'neutral' | 'positive' | 'negative'
type Size = 'sm' | 'md' | 'lg' | 'xl'

const SIZE: Record<Size, string> = {
  sm: 'text-sm font-semibold',
  md: 'text-base font-semibold',
  lg: 'font-display text-lg font-semibold',
  xl: 'font-display text-[28px] leading-tight font-semibold md:text-[30px]',
}

/**
 * Сума грошей. `value` — копійки. Колір «auto»: зелений для додатних, червоний для від'ємних
 * (лише коли знак має зміст: прибуток, «+» / «−» операції). Знак завжди дублює колір.
 * Звичайно — цілі гривні (менше 1 грн — з копійками); `exact` — до копійки без «,00»
 * (картка окремої оплати чи витрати).
 */
export function Money({
  value,
  sign = 'auto',
  tone = 'neutral',
  size = 'md',
  className,
  exact = false,
}: {
  value: number
  sign?: 'auto' | 'always' | 'never'
  tone?: Tone
  size?: Size
  className?: string
  exact?: boolean
}) {
  // колір — за точним значенням: збиток 0,40 грн — червоний (і показаний як «−0,40 грн»)
  const resolved =
    tone === 'auto' ? (value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral') : tone
  return (
    <span
      className={cn(
        'num',
        SIZE[size],
        resolved === 'positive' && 'text-positive',
        resolved === 'negative' && 'text-negative',
        className,
      )}
    >
      {formatSignedMoney(value, sign, exact)}
    </span>
  )
}

/**
 * Під підсумком звіту: суми округлено до цілих гривень, тож сума рядків може відрізнятися від
 * «Разом» (за багатьох рядків — і більш ніж на 1–2 грн). Показується лише тоді, коли розбіжність
 * справді є; обчислення не змінюються.
 */
export function RoundingNote({ parts, total }: { parts: readonly number[]; total: number }) {
  if (!hasRoundingGap(parts, total)) return null
  return (
    <p className="text-xs text-muted-foreground">
      Суми округлено до цілих гривень, тому сума рядків може відрізнятися від загального підсумку.
      Підсумок розраховується за точними сумами.
    </p>
  )
}
