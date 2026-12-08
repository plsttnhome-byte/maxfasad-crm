/**
 * Форматування та розбір сум і дат для інтерфейсу (uk-UA, UAH).
 * Суми всередині інтерфейсу — у копійках (цілі числа), щоб уникнути похибок float.
 */

const moneyFormatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 })

const dateFormatter = new Intl.DateTimeFormat('uk-UA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Europe/Kyiv',
})

/**
 * Копійки → цілі гривні для показу: половина — від нуля (790 451 → 7 905). Лише відображення:
 * розрахунки, база й CSV лишаються з копійками. Ціни за одиницю — formatPrice().
 */
export function roundHryvnias(kopecks: number): number {
  const h = Math.sign(kopecks) * Math.round(Math.abs(kopecks) / 100)
  return h === 0 ? 0 : h // без «−0»
}

/**
 * Звичайна сума — цілі гривні: 790451 → «7 905 грн». Пробіли — нерозривні, як у uk-UA.
 * Ненульова сума менше 1 грн — з копійками («0,40 грн»), щоб вона не виглядала як «0 грн».
 */
export function formatMoney(kopecks: number): string {
  if (kopecks !== 0 && Math.abs(kopecks) < 100) return formatMoneyExact(kopecks)
  return `${moneyFormatter.format(roundHryvnias(kopecks))} грн`
}

const exactMoneyFormatter = new Intl.NumberFormat('uk-UA', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** Скільки копійок покаже `formatMoney`: цілі гривні, ненульова сума менше 1 грн — як є. */
export function shownKopecks(kopecks: number): number {
  return kopecks !== 0 && Math.abs(kopecks) < 100 ? kopecks : roundHryvnias(kopecks) * 100
}

/**
 * Чи відрізняється сума показаних (округлених) рядків від показаного підсумку. Підсумок рахується з
 * точних сум, тож різниця можлива (що більше рядків, то вона може бути більшою) — тоді її треба
 * пояснити. `parts` — зі своїм знаком (те, що віднімається, — від'ємне).
 */
export function hasRoundingGap(parts: readonly number[], total: number): boolean {
  return parts.reduce((s, p) => s + shownKopecks(p), 0) !== shownKopecks(total)
}

/**
 * Сума до копійки — лише в рядках повного розрахунку «кількість × ціна = сума», щоб він сходився:
 * 3333 → «33,33 грн», 30000 → «300 грн» (без «,00»). Звичайні суми — `formatMoney` (цілі гривні).
 */
export function formatMoneyExact(kopecks: number): string {
  const text = exactMoneyFormatter.format(kopecks / 100).replace(/,00$/, '')
  return `${text === '-0' ? '0' : text} грн`
}

/**
 * Сума зі знаком для інтерфейсу. Мінус — типографський «−», щоб не плутати з дефісом.
 * `auto`: мінус лише для від'ємних; `always`: також «+» для додатних; `never`: без знака.
 * Знак — за точним значенням: збиток 0,40 грн — «−0,40 грн», а не «0 грн» (ненульова сума менше
 * 1 грн показується з копійками, тож «−0 грн» не буває). `exact` — до копійки (картка операції, історія).
 */
export function formatSignedMoney(
  kopecks: number,
  sign: 'auto' | 'always' | 'never' = 'auto',
  exact = false,
): string {
  const abs = exact ? formatMoneyExact(Math.abs(kopecks)) : formatMoney(Math.abs(kopecks))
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

/**
 * Розбирає десяткове число, введене людиною («12,5», «1 200.125»), у рядок для бази («12.5»).
 * `null` — якщо це не невід'ємне число або знаків після коми більше за `maxDecimals`.
 */
export function parseDecimal(input: string, maxDecimals: number): string | null {
  const normalized = input.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized)
  if (!match || (match[2]?.length ?? 0) > maxDecimals) return null
  const [whole = '0', fraction = ''] = normalized.split('.')
  const head = whole.replace(/^0+(?=\d)/, '')
  const tail = fraction.replace(/0+$/, '')
  return tail ? `${head}.${tail}` : head
}

const qtyFormatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 })
// точна ціна — як збережено в базі (до 4 знаків), без зайвих нулів
const priceFormatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 4 })
// довідкова ціна — до десятих; менше 1 грн — до копійок (щоб 0,04 не стало «0»)
const shortPriceFormatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 })
const smallPriceFormatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 })

/** Кількість: «12», «2,375». */
export function formatQty(value: number | string | null | undefined): string {
  return qtyFormatter.format(Number(value ?? 0))
}

/**
 * Точна ціна за одиницю — для розрахунків «кількість × ціна = сума»: як збережено в базі, до 4 знаків,
 * без зайвих нулів — «800 грн», «12,5 грн», «33,3333 грн». Тоді показаний розрахунок сходиться із сумою.
 */
export function formatPrice(value: number | string | null | undefined): string {
  const text = priceFormatter.format(Number(value ?? 0))
  return `${text === '-0' ? '0' : text} грн`
}

/**
 * Довідкова ціна (картка товару, списки): до десятих — «266,7 грн», «12,5 грн», «800 грн».
 * Менше 1 грн — до копійок («0,04 грн»), щоб дрібна ціна не показалась як «0». Лише показ:
 * у розрахунках і там, де ціна — частина «кількість × ціна = сума», — `formatPrice`.
 */
export function formatPriceShort(value: number | string | null | undefined): string {
  const n = Number(value ?? 0)
  const text = (Math.abs(n) < 1 ? smallPriceFormatter : shortPriceFormatter).format(n)
  return `${text === '-0' ? '0' : text} грн`
}

/** Рядок бази («12.5») → значення для поля введення («12,5»). */
export function decimalToInput(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  return String(value).replace('.', ',')
}

const pluralRules = new Intl.PluralRules('uk-UA')

/** «1 товар», «2 товари», «5 товарів», «21 товар» — форма за правилами української мови. */
export function formatCount(n: number, forms: { one: string; few: string; many: string }): string {
  const rule = pluralRules.select(n)
  const word = rule === 'one' ? forms.one : rule === 'few' ? forms.few : forms.many
  return `${n.toLocaleString('uk-UA')} ${word}`
}
