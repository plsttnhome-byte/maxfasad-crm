/**
 * Розрахунки складу в інтерфейсі — лише для підказок у формах. Справжню собівартість
 * рахує база (`recost_item`): ці функції не замінюють її, а показують «приблизно».
 * Усе через цілі масштабовані числа (BigInt), без похибок float.
 */

/** «12.5» → 12500n при масштабі 3. */
function scaled(value: string, decimals: number): bigint {
  const [whole = '0', fraction = ''] = value.split('.')
  return (
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0').slice(0, decimals) || '0')
  )
}

/** Ділення з округленням половини від нуля (для невід'ємних). */
function roundDiv(a: bigint, b: bigint): bigint {
  return (a * 2n + b) / (b * 2n)
}

/** Сума закупівлі в копійках: round(кількість × ціна, 2) — як у базі. */
export function lineTotalKopecks(qty: string, unitPrice: string): number {
  const product = scaled(qty, 3) * scaled(unitPrice, 4) // масштаб 10^7
  return Number(roundDiv(product, 100_000n))
}

/** Приблизна собівартість списання в копійках за середньою: round(кількість × avg, 2). */
export function estimateCostKopecks(qty: string, avgCost: number | string | null): number {
  if (avgCost === null || avgCost === '') return 0
  return lineTotalKopecks(qty, String(avgCost))
}

/** Ціна відрізняється від попередньої більше ніж на 30 %. */
export function priceDiffersMuch(price: string, previous: number | string | null): boolean {
  if (previous === null || previous === '' || Number(previous) <= 0) return false
  const p = scaled(price, 4)
  const prev = scaled(String(previous), 4)
  const diff = p > prev ? p - prev : prev - p
  return diff * 10n > prev * 3n
}

/** Порівняння кількостей: на скільки вказане більше за доступне (0 — вистачає). */
export function shortageQty(requested: string, available: number | string): number {
  const req = scaled(requested, 3)
  const av = scaled(String(available), 3)
  return req > av ? Number(req - av) / 1000 : 0
}

/** Товар нижче мінімуму. */
export function isLowStock(item: { stock_qty: number; min_stock: number | null }): boolean {
  return item.min_stock !== null && Number(item.stock_qty) < Number(item.min_stock)
}

/** Скільки докупити до мінімального залишку: мінімум − залишок (0, якщо не нижче мінімуму). */
export function replenishQty(item: { stock_qty: number; min_stock: number | null }): number {
  if (item.min_stock === null) return 0
  const diff = scaled(String(item.min_stock), 3) - scaled(String(item.stock_qty), 3)
  return diff > 0n ? Number(diff) / 1000 : 0
}
