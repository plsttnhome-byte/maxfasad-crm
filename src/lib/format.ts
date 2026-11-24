/**
 * Форматування та розбір сум і дат для інтерфейсу (uk-UA, UAH).
 * Суми всередині інтерфейсу — у копійках (цілі числа), щоб уникнути похибок float.
 */

const moneyFormatter = new Intl.NumberFormat('uk-UA', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

const dateFormatter = new Intl.DateTimeFormat('uk-UA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Europe/Kyiv',
})

/** 120050 → «1 200,5 грн». Пробіли — нерозривні, як у uk-UA. */
export function formatMoney(kopecks: number): string {
  return `${moneyFormatter.format(kopecks / 100)} грн`
}

/**
 * Сума зі знаком для інтерфейсу. Мінус — типографський «−», щоб не плутати з дефісом.
 * `auto`: мінус лише для від'ємних; `always`: також «+» для додатних; `never`: без знака.
 */
export function formatSignedMoney(
  kopecks: number,
  sign: 'auto' | 'always' | 'never' = 'auto',
): string {
  const abs = formatMoney(Math.abs(kopecks))
  if (sign === 'never' || kopecks === 0) return abs
  if (kopecks < 0) return `−${abs}`
  return sign === 'always' ? `+${abs}` : abs
}

/**
 * Розбирає суму, введену людиною, у копійки.
 * Приймає «1 200,50», «1200.5», «1200», пробіли й нерозривні пробіли.
 * Повертає `null`, якщо рядок не є коректною невід'ємною сумою з не більш ніж 2 знаками після коми.
 */
export function parseMoney(input: string): number | null {
  const normalized = input.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  const [whole = '0', fraction = ''] = normalized.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

/** Ділова дата `YYYY-MM-DD` (тип `date` у БД) → «17.11.2026». */
export function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  // Полудень UTC — щоб дата не «з'їжджала» через часовий пояс.
  return dateFormatter.format(new Date(Date.UTC(y, m - 1, d, 12)))
}

/** Сьогоднішня дата за Києвом у форматі `YYYY-MM-DD`. */
export function todayKyiv(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(now)
}
