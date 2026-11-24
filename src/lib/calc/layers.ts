/**
 * Смуга «Шари»: як вартість робіт розкладається на матеріали, інші витрати й прибуток.
 * Усі значення — копійки. Ширини — відсотки від більшого з (вартість робіт, собівартість),
 * тому при збитку смуга не «стискає» витрати, а показує, на скільки вони вийшли за ціну.
 */
export type LayerInput = {
  /** Вартість робіт; `null`, якщо ще не вказана. */
  price: number | null
  materials: number
  expenses: number
}

export type LayerResult = {
  cost: number
  /** price − cost; `null` без вартості робіт. */
  profit: number | null
  /** Ширини сегментів у відсотках від шкали (сума ≤ 100). */
  materialsPct: number
  expensesPct: number
  profitPct: number
  /** Позиція вартості робіт на шкалі (лише коли витрати її перевищили). */
  pricePct: number | null
  /** Частина шкали понад вартість робіт — збиток. */
  lossPct: number
  isLoss: boolean
}

const pct = (part: number, total: number) => (total > 0 ? (part / total) * 100 : 0)

export function layerSegments({ price, materials, expenses }: LayerInput): LayerResult {
  const m = Math.max(0, materials)
  const e = Math.max(0, expenses)
  const cost = m + e
  const profit = price === null ? null : price - cost
  const scale = Math.max(price ?? 0, cost)
  const isLoss = profit !== null && profit < 0

  return {
    cost,
    profit,
    materialsPct: pct(m, scale),
    expensesPct: pct(e, scale),
    profitPct: profit !== null && profit > 0 ? pct(profit, scale) : 0,
    pricePct: isLoss && price !== null ? pct(price, scale) : null,
    lossPct: isLoss && profit !== null ? pct(-profit, scale) : 0,
    isLoss,
  }
}

/** Маржа з точністю до 0,1 %, половина — від нуля; `null`, якщо знаменник 0 або немає ціни. */
export function marginPercent(profit: number | null, base: number | null): number | null {
  if (profit === null || base === null || base === 0) return null
  const tenths = (profit / base) * 1000
  return (Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10
}

/** «45,5 %» або «—». */
export function formatPercent(value: number | null): string {
  if (value === null) return '—'
  const text = Math.abs(value).toLocaleString('uk-UA', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
  return `${value < 0 ? '−' : ''}${text} %`
}
