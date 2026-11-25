/**
 * Гроші між базою і інтерфейсом. У базі — numeric(14,2) у гривнях (PostgREST віддає число),
 * в інтерфейсі — цілі копійки. Округлення лише тут.
 */
export function toKopecks(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.round(n * 100)
}

/** Копійки → гривні для запису в базу (рівно 2 знаки, без похибок float у рядку). */
export function toHryvnias(kopecks: number): string {
  const sign = kopecks < 0 ? '-' : ''
  const abs = Math.abs(Math.round(kopecks))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Копійки → рядок для поля введення: «1 200», «1 200,5». */
export function kopecksToInput(kopecks: number | null): string {
  if (kopecks === null) return ''
  const whole = Math.floor(kopecks / 100)
  const rest = kopecks % 100
  const head = whole.toLocaleString('uk-UA').replace(/\s/g, ' ')
  if (rest === 0) return head
  return `${head},${String(rest).padStart(2, '0').replace(/0$/, '')}`
}
