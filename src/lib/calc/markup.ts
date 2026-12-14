/**
 * Націнка на матеріали — для КОЖНОГО запису «Використано на об'єкті» окремо (міграція 20261214180000).
 * Ті самі правила, що в базі (`v_object_summary`, `complete_object`):
 *  - собівартість запису — FIFO (`usages.total_cost`), не змінюється;
 *  - націнка запису = round(собівартість запису × його відсоток / 100, 2), половина — від нуля;
 *  - матеріали для клієнта = Σ (собівартість + націнка) записів;
 *  - загальна сума для клієнта (objects.price) від матеріалів НЕ змінюється (міграція 20261215150000);
 *  - заробіток на матеріалах = Σ (для клієнта − закупівля) — частина прибутку, лише для показу;
 *  - прибуток = загальна сума − закупівля матеріалів − інші витрати. Усі суми — копійки.
 */

export const MAX_MARKUP_PERCENT = 1000

/** «30», «12,5», «7.25» → число; `null` — не число, < 0, > 1000 або більше 2 знаків після коми. */
export function parsePercent(input: string): number | null {
  const normalized = input.replace(/[\s  %]/g, '').replace(',', '.')
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized)
  if (!match) return null
  const value = Number(normalized)
  if (!Number.isFinite(value) || value > MAX_MARKUP_PERCENT) return null
  return value
}

/** Відсоток для показу й поля введення: «30», «12,5», «7,25» (без « %»). */
export function percentToInput(value: number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return String(Number(value)).replace('.', ',')
}

/** «30 %», «12,5 %». */
export function formatMarkupPercent(value: number): string {
  return `${percentToInput(value)} %`
}

/** Націнка одного запису, копійки: round(собівартість × відсоток / 100), половина — від нуля. */
export function markupAmount(costK: number, percent: number): number {
  const hundredths = BigInt(Math.round(percent * 100))
  const n = BigInt(Math.round(costK)) * hundredths
  const d = 10000n
  let q = n / d
  const r = n % d
  const absR = r < 0n ? -r : r
  if (absR * 2n >= d) q += n < 0n ? -1n : 1n
  return Number(q)
}

/**
 * Запис матеріалу для розрахунку (міграція 20261215090000) — один із двох способів:
 *  - «Відсоток»: `percent` → для клієнта = собівартість + round(собівартість × % / 100);
 *  - «Ціна для клієнта»: `unitPrice` (копійки за одиницю) → для клієнта = round(кількість × ціна);
 *    націнка = для клієнта − собівартість (може бути від'ємною — нижче собівартості).
 * Без жодного — для клієнта = собівартість (старий розрахунок). Собівартість — копійки (FIFO).
 */
export type MarkupRecord = {
  cost: number
  percent: number | null | undefined
  qty?: number
  unitPrice?: number | null
}

/** Сума для клієнта за кількість × ціну за одиницю, копійки: round(кількість × ціна), як numeric round. */
export function qtyTimesPrice(qty: number, unitPriceK: number): number {
  const n = BigInt(Math.round(qty * 1000)) * BigInt(Math.round(unitPriceK))
  const d = 1000n
  let q = n / d
  const r = n % d
  const absR = r < 0n ? -r : r
  if (absR * 2n >= d) q += n < 0n ? -1n : 1n
  return Number(q)
}

/** Скільки цей запис коштує для клієнта, копійки (те саме правило, що usage_client_amount у базі). */
export function recordClientAmount(r: MarkupRecord): number {
  if (r.unitPrice !== null && r.unitPrice !== undefined)
    return qtyTimesPrice(r.qty ?? 0, r.unitPrice)
  if (r.percent !== null && r.percent !== undefined) return r.cost + markupAmount(r.cost, r.percent)
  return r.cost
}

/** Націнка запису = для клієнта − собівартість; без способу — 0. */
export function recordMarkup(r: MarkupRecord): number {
  return recordClientAmount(r) - r.cost
}

/**
 * Відсоток, який вийшов, — лише для показу, до десятих («≈ 21,0 %»): націнка / собівартість.
 * Собівартість 0 → `null` («—»).
 */
export function shownPercent(markupK: number, costK: number): number | null {
  if (costK === 0) return null
  const tenths = (markupK / costK) * 1000
  return (Math.sign(tenths) * Math.round(Math.abs(tenths))) / 10
}

/**
 * Гроші об'єкта (міграція 20261215150000): одна система для всіх об'єктів.
 *  - total — загальна сума, погоджена з клієнтом (робота + матеріали); матеріали її не змінюють;
 *  - materials — закупівельна вартість використаних матеріалів (реальні витрати);
 *  - earnings — заробіток на матеріалах = Σ (ціна для клієнта − закупівля): ЧАСТИНА прибутку, лише для
 *    показу, до прибутку вдруге не додається;
 *  - materialsPrice — матеріали для клієнта (частина загальної суми); workShare — решта на роботу;
 *  - profit — загальна сума − закупівля матеріалів − інші витрати (рахується один раз).
 * Усі суми — копійки.
 */
export type ObjectMoney = {
  /** Загальна сума для клієнта; `null` — не вказана. */
  total: number | null
  materials: number
  expenses: number
  earnings: number
  materialsPrice: number
  /** На роботу = загальна сума − матеріали для клієнта; `null` — сума не вказана. */
  workShare: number | null
  profit: number | null
}

function money(
  total: number | null,
  materials: number,
  expenses: number,
  earnings: number,
): ObjectMoney {
  const materialsPrice = materials + earnings
  return {
    total,
    materials,
    expenses,
    earnings,
    materialsPrice,
    workShare: total === null ? null : total - materialsPrice,
    profit: total === null ? null : total - materials - expenses,
  }
}

/** Незавершений об'єкт — з його активних записів матеріалів (кожен зі своїм способом ціни). */
export function activeObjectMoney(input: {
  total: number | null
  records: readonly MarkupRecord[]
  expenses: number
}): ObjectMoney {
  const materials = input.records.reduce((s, r) => s + r.cost, 0)
  const earnings = input.records.reduce((s, r) => s + recordMarkup(r), 0)
  return money(input.total, materials, input.expenses, earnings)
}

/** Незавершений об'єкт — з підсумків бази (`v_object_summary`: materials_total, markup_amount). */
export function objectMoneyFromSummary(input: {
  total: number | null
  materials: number
  expenses: number
  earnings: number
}): ObjectMoney {
  return money(input.total, input.materials, input.expenses, input.earnings)
}

/**
 * Завершений об'єкт: зафіксовані при завершенні суми + виправлення після нього. Загальна сума змінюється
 * лише виправленням самої суми; закупівля й витрати — за виправленнями; заробіток на матеріалах і
 * матеріали для клієнта — як зафіксовано при завершенні.
 */
export function completedObjectMoney(input: {
  finalPrice: number
  finalMaterials: number
  finalExpenses: number
  /** final_markup_amount; завершено до 15.12 без націнки — `null` (= 0). */
  finalEarnings: number | null | undefined
  /** Виправлення (копійки): сума (нове − старе), матеріали й витрати (старе − нове). */
  fix: { price: number; materials: number; expenses: number }
}): ObjectMoney {
  const { finalPrice, finalMaterials, finalExpenses, fix } = input
  const earnings = input.finalEarnings ?? 0
  const total = finalPrice + fix.price
  const materials = finalMaterials - fix.materials
  const expenses = finalExpenses - fix.expenses
  return {
    total,
    materials,
    expenses,
    earnings,
    materialsPrice: finalMaterials + earnings,
    workShare: total - (finalMaterials + earnings),
    profit: total - materials - expenses,
  }
}
