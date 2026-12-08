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

/** Партія складу з поточним залишком (рядок `stock_layers`). */
export type FifoLayer = { remaining_qty: number | string; remaining_value: number | string }

export type FifoLine<L extends FifoLayer> = {
  layer: L
  /** Скільки взято з партії. */
  qty: number
  /** Вартість взятого, копійки. */
  kopecks: number
}

/**
 * Що спише FIFO з партій (уже впорядкованих: дата → seq): найстаріша першою; уся
 * партія — уся її вартість, частина — round(взято × вартість / кількість, 2), як у `recost_item`.
 * `enough` = false, якщо партій не вистачає.
 */
export function fifoTake<L extends FifoLayer>(
  layers: readonly L[],
  qty: string,
): { lines: FifoLine<L>[]; kopecks: number; enough: boolean } {
  let need = scaled(qty, 3)
  const lines: FifoLine<L>[] = []
  let total = 0n
  for (const layer of layers) {
    if (need <= 0n) break
    const rq = scaled(String(layer.remaining_qty), 3)
    if (rq <= 0n) continue
    const rv = scaled(String(layer.remaining_value), 2)
    const take = need < rq ? need : rq
    const value = take === rq ? rv : roundDiv(take * rv, rq)
    lines.push({ layer, qty: Number(take) / 1000, kopecks: Number(value) })
    total += value
    need -= take
  }
  return { lines, kopecks: Number(total), enough: need <= 0n }
}

/** Партія з місцем у черзі FIFO (дата закупівлі → seq). */
export type QueuedLayer = FifoLayer & { id: string; date: string; seq: number }

/** Як `scaled`, але й для від'ємних («-8.82»). */
function signedScaled(value: number | string, decimals: number): bigint {
  const text = String(value)
  return text.startsWith('-') ? -scaled(text.slice(1), decimals) : scaled(text, decimals)
}

/** «12.5» + «0.25» (доданки можуть бути від'ємними) з точністю `decimals` знаків — рядком. */
function addDecimals(a: number | string, b: number | string, decimals: number): string {
  const sum = signedScaled(a, decimals) + signedScaled(b, decimals)
  const abs = sum < 0n ? -sum : sum
  const k = 10n ** BigInt(decimals)
  const frac = (abs % k).toString().padStart(decimals, '0')
  return `${sum < 0n ? '-' : ''}${abs / k}.${frac}`
}

/**
 * Партії для автоматичної ціни під час зміни коригування: те, що воно вже взяло (`own`), повертається
 * у свої партії, а різницю його ручної ціни, перенесену на решту партій (`revalued`: зміна вартості
 * партії, − зменшила), повернуто назад — партії такі, ніби цього списання не було. Результат — у порядку FIFO.
 * Для меншої або тієї самої кількості — точно; для більшої — як нині лежать партії (наближено).
 */
export function layersWithOwn<L extends QueuedLayer>(
  remaining: readonly L[],
  own: readonly { qty: number | string; value: number | string; layer: Omit<L, keyof FifoLayer> }[],
  revalued: readonly { layer_id: string; amount: number | string }[] = [],
): L[] {
  const byId = new Map<string, L>()
  for (const l of remaining) byId.set(l.id, { ...l })
  for (const o of own) {
    const prev = byId.get(o.layer.id)
    byId.set(o.layer.id, {
      ...(prev ?? o.layer),
      remaining_qty: addDecimals(prev?.remaining_qty ?? 0, o.qty, 3),
      remaining_value: addDecimals(prev?.remaining_value ?? 0, o.value, 2),
    } as L)
  }
  for (const r of revalued) {
    const layer = byId.get(r.layer_id)
    // партію вже вичерпали пізніші записи — її частку точно порахує база
    if (!layer) continue
    const back = String(r.amount).startsWith('-') ? String(r.amount).slice(1) : `-${r.amount}`
    byId.set(r.layer_id, { ...layer, remaining_value: addDecimals(layer.remaining_value, back, 2) })
  }
  return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)
}

/** Ціна одиниці (грн, до 4 знаків) з суми в копійках і кількості: 30000 коп. / 3 → 100. */
export function unitPriceOf(kopecks: number, qty: number | string): number | null {
  const q = scaled(String(qty), 3)
  if (q <= 0n) return null
  // копійки × 100 × 1000 / кількість×1000 = ціна з масштабом 10^4
  return Number(roundDiv(BigInt(kopecks) * 100_000n, q)) / 10_000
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

/**
 * Потрібно поповнити: залишок на мінімумі або нижче (залишок ≤ мінімум). Одне правило для картки
 * товару, списку «Поповнити», лічильника на Складі й Головної. Без мінімуму — ніколи.
 */
export function isLowStock(item: { stock_qty: number; min_stock: number | null }): boolean {
  return item.min_stock !== null && Number(item.stock_qty) <= Number(item.min_stock)
}

/** Скільки докупити до мінімального залишку: мінімум − залишок (0, якщо не нижче мінімуму). */
export function replenishQty(item: { stock_qty: number; min_stock: number | null }): number {
  if (item.min_stock === null) return 0
  const diff = scaled(String(item.min_stock), 3) - scaled(String(item.stock_qty), 3)
  return diff > 0n ? Number(diff) / 1000 : 0
}
