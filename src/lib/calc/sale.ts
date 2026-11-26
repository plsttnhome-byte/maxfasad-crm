/**
 * Розподіл «Фактично отримано» між рядками продажу — той самий алгоритм, що й у `save_sale()`
 * (docs/PLAN.md, розділ 4):
 * - пропорційно сумі рядка за прайсом; якщо прайс разом 0 — пропорційно кількості;
 * - дробові частини копійок відкидаються, залишок по 1 коп. — рядкам з найбільшою відкинутою
 *   часткою, рівність — порядок рядків;
 * - Σ = отримано.
 * Усе в цілих числах (BigInt), без похибок float. Суми — копійки, кількість — рядок «12.5».
 */

const QTY_SCALE = 1000n

function qtyUnits(qty: string): bigint {
  const [whole = '0', fraction = ''] = qty.split('.')
  return BigInt(whole) * QTY_SCALE + BigInt(fraction.padEnd(3, '0').slice(0, 3) || '0')
}

export type SaleLineInput = {
  /** Сума рядка за прайсом, копійки. */
  listAmount: number
  /** Кількість рядком («12.5»). */
  qty: string
}

/** Частки отриманого по рядках (копійки), у порядку рядків. */
export function splitReceived(lines: readonly SaleLineInput[], received: number): number[] {
  if (lines.length === 0) return []
  const listTotal = lines.reduce((s, l) => s + BigInt(l.listAmount), 0n)
  const basis = lines.map((l) => (listTotal > 0n ? BigInt(l.listAmount) : qtyUnits(l.qty)))
  const total = basis.reduce((s, b) => s + b, 0n)
  const r = BigInt(received)
  if (total === 0n) return lines.map(() => 0)

  // exact = r × basis / total: ціла частина + залишок (спільний знаменник — порівнюємо залишки)
  const parts = basis.map((b, index) => ({ index, floor: (r * b) / total, rest: (r * b) % total }))
  let left = r - parts.reduce((s, p) => s + p.floor, 0n)
  const order = [...parts].sort((a, b) =>
    a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1,
  )
  for (const p of order) {
    if (left <= 0n) break
    p.floor += 1n
    left -= 1n
  }
  return parts.map((p) => Number(p.floor))
}

/** Маржа продажу = прибуток ÷ отримано (до 0,1 %); отримано 0 → `null` («—»). */
export { marginPercent as saleMargin } from './layers'
