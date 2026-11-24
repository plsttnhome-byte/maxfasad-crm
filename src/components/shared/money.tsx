import { cn } from '@/lib/utils'
import { formatSignedMoney } from '@/lib/format'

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
 */
export function Money({
  value,
  sign = 'auto',
  tone = 'neutral',
  size = 'md',
  className,
}: {
  value: number
  sign?: 'auto' | 'always' | 'never'
  tone?: Tone
  size?: Size
  className?: string
}) {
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
      {formatSignedMoney(value, sign)}
    </span>
  )
}
