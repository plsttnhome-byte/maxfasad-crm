/**
 * Фінанси — чисті функції над рядками `v_operations` (єдине джерело). Суми — копійки.
 * Кожен показник — сума рядків за період, тому деталізація завжди дорівнює підсумку.
 * Скасовані рядки видно в списках, але в жодну суму вони не входять.
 *
 *   ГРОШІ    надійшло = оплати + продажі;  витрачено = закупівлі + витрати
 *   СКЛАД    на кінець = поточна вартість складу − рух складу після кінця періоду;
 *            на початок = на кінець − (закуплено − на об'єкти − продано ± коригування за період)
 *   ПРИБУТОК бізнес = з робіт (завершення) + з продажів + виправлення − загальні витрати
 *            − списання складу («Списати зі складу»)
 *   МАРЖА    робіт = з робіт ÷ вартість робіт завершених; продажів = з продажів ÷ отримано;
 *            бізнесу = прибуток бізнесу ÷ (вартість робіт завершених + отримано за продажі)
 */
import { toKopecks } from '@/lib/money'
import { marginPercent } from './layers'

export type OpKind =
  'payment' | 'sale' | 'purchase' | 'expense' | 'usage' | 'completion' | 'correction' | 'adjustment'

export const OP_KINDS: OpKind[] = [
  'payment',
  'sale',
  'purchase',
  'expense',
  'usage',
  'completion',
  'correction',
  'adjustment',
]

/** Рядок `v_operations` так, як його віддає база (усі поля можуть бути null). */
export type OperationRow = {
  kind: string | null
  id: string | null
  date: string | null
  happened_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  object_id: string | null
  object_address: string | null
  party_name: string | null
  category_id: string | null
  category_name: string | null
  category_key: string | null
  item_id: string | null
  item_name: string | null
  qty: number | null
  title: string | null
  comment: string | null
  money_in: number | null
  money_out: number | null
  stock_in: number | null
  stock_out_objects: number | null
  stock_out_sales: number | null
  profit: number | null
  revenue: number | null
  source_table: string | null
  source_id: string | null
  old_value: number | null
  new_value: number | null
  /** Списання зі складу: − вартість за собівартістю (старі перерахунки — скасовані); 0 в інших рядках. */
  stock_adjust: number | null
}

export type Op = {
  kind: OpKind
  id: string
  date: string
  happenedAt: string
  cancelled: boolean
  cancelReason: string
  objectId: string | null
  objectAddress: string | null
  party: string | null
  categoryId: string | null
  categoryName: string | null
  categoryKey: string | null
  itemId: string | null
  itemName: string | null
  qty: number | null
  title: string
  comment: string
  moneyIn: number
  moneyOut: number
  stockIn: number
  stockOutObjects: number
  stockOutSales: number
  profit: number
  revenue: number
  sourceTable: string | null
  sourceId: string | null
  oldValue: number | null
  newValue: number | null
  stockAdjust: number
}

export function toOp(r: OperationRow): Op {
  return {
    kind: (r.kind ?? 'payment') as OpKind,
    id: r.id ?? '',
    date: r.date ?? '',
    happenedAt: r.happened_at ?? '',
    cancelled: r.cancelled_at !== null,
    cancelReason: r.cancel_reason ?? '',
    objectId: r.object_id,
    objectAddress: r.object_address,
    party: r.party_name,
    categoryId: r.category_id,
    categoryName: r.category_name,
    categoryKey: r.category_key,
    itemId: r.item_id,
    itemName: r.item_name,
    qty: r.qty,
    title: r.title ?? '',
    comment: r.comment ?? '',
    moneyIn: toKopecks(r.money_in),
    moneyOut: toKopecks(r.money_out),
    stockIn: toKopecks(r.stock_in),
    stockOutObjects: toKopecks(r.stock_out_objects),
    stockOutSales: toKopecks(r.stock_out_sales),
    profit: toKopecks(r.profit),
    revenue: toKopecks(r.revenue),
    sourceTable: r.source_table,
    sourceId: r.source_id,
    oldValue: r.old_value === null ? null : toKopecks(r.old_value),
    newValue: r.new_value === null ? null : toKopecks(r.new_value),
    stockAdjust: toKopecks(r.stock_adjust),
  }
}

// ---------------------------------------------------------------------------
// Періоди (ділові дати `YYYY-MM-DD`)
// ---------------------------------------------------------------------------

export type Period = { from: string; to: string }

const toUtc = (d: string) => {
  const [y = 0, m = 1, day = 1] = d.split('-').map(Number)
  return Date.UTC(y, m - 1, day)
}
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10)
const DAY = 86_400_000

export function addDays(d: string, n: number): string {
  return fromUtc(toUtc(d) + n * DAY)
}

/** Місяць `YYYY-MM` → період з першого до останнього дня. */
export function monthPeriod(ym: string): Period {
  const [y = 2026, m = 1] = ym.split('-').map(Number)
  return { from: fromUtc(Date.UTC(y, m - 1, 1)), to: fromUtc(Date.UTC(y, m, 0)) }
}

export function shiftMonth(ym: string, n: number): string {
  const [y = 2026, m = 1] = ym.split('-').map(Number)
  return fromUtc(Date.UTC(y, m - 1 + n, 1)).slice(0, 7)
}

/** Повний календарний місяць? Тоді це місяць `YYYY-MM`, інакше null. */
export function periodMonth(p: Period): string | null {
  const ym = p.from.slice(0, 7)
  const m = monthPeriod(ym)
  return m.from === p.from && m.to === p.to ? ym : null
}

export function periodDays(p: Period): number {
  return Math.round((toUtc(p.to) - toUtc(p.from)) / DAY) + 1
}

/** Попередній період: місяць — попередній місяць; інакше стільки ж днів перед ним. */
export function previousPeriod(p: Period): Period {
  const ym = periodMonth(p)
  if (ym) return monthPeriod(shiftMonth(ym, -1))
  const days = periodDays(p)
  return { from: addDays(p.from, -days), to: addDays(p.from, -1) }
}

const inPeriod = (o: Op, p: Period) => o.date >= p.from && o.date <= p.to

// ---------------------------------------------------------------------------
// Огляд
// ---------------------------------------------------------------------------

export type Overview = {
  money: {
    in: number
    payments: number
    sales: number
    out: number
    purchases: number
    expenses: number
    net: number
  }
  stock: {
    start: number
    bought: number
    toObjects: number
    sold: number
    /** Списання зі складу за період (від'ємне число або 0). */
    adjusted: number
    end: number
  }
  profit: {
    works: number
    worksRevenue: number
    sales: number
    salesRevenue: number
    corrections: number
    generalExpenses: number
    /** Списання складу (від'ємне число або 0). */
    writeOffs: number
    business: number
    marginWorks: number | null
    marginSales: number | null
    marginBusiness: number | null
  }
}

const sum = (ops: readonly Op[], f: (o: Op) => number) => ops.reduce((s, o) => s + f(o), 0)
const stockNet = (o: Op) => o.stockIn - o.stockOutObjects - o.stockOutSales + o.stockAdjust

/**
 * Показники періоду. `ops` — рядки щонайменше від початку періоду до сьогодні (для складу);
 * `stockNow` — поточна вартість складу (Σ items.stock_value).
 */
export function overview(ops: readonly Op[], p: Period, stockNow: number): Overview {
  const active = ops.filter((o) => !o.cancelled)
  const cur = active.filter((o) => inPeriod(o, p))
  const by = (k: OpKind) => cur.filter((o) => o.kind === k)

  const payments = sum(by('payment'), (o) => o.moneyIn)
  const sales = sum(by('sale'), (o) => o.moneyIn)
  const purchases = sum(by('purchase'), (o) => o.moneyOut)
  const expenses = sum(by('expense'), (o) => o.moneyOut)

  const after = sum(
    active.filter((o) => o.date > p.to),
    stockNet,
  )
  const bought = sum(cur, (o) => o.stockIn)
  const toObjects = sum(cur, (o) => o.stockOutObjects)
  const sold = sum(cur, (o) => o.stockOutSales)
  const adjusted = sum(cur, (o) => o.stockAdjust)
  const end = stockNow - after
  const start = end - (bought - toObjects - sold + adjusted)

  const works = sum(by('completion'), (o) => o.profit)
  const worksRevenue = sum(by('completion'), (o) => o.revenue)
  const salesProfit = sum(by('sale'), (o) => o.profit)
  const salesRevenue = sum(by('sale'), (o) => o.revenue)
  const corrections = sum(by('correction'), (o) => o.profit)
  const generalExpenses = sum(
    by('expense').filter((o) => o.objectId === null),
    (o) => o.moneyOut,
  )
  const writeOffs = sum(by('adjustment'), (o) => o.profit)
  const business = sum(cur, (o) => o.profit)

  return {
    money: {
      in: payments + sales,
      payments,
      sales,
      out: purchases + expenses,
      purchases,
      expenses,
      net: payments + sales - purchases - expenses,
    },
    stock: { start, bought, toObjects, sold, adjusted, end },
    profit: {
      works,
      worksRevenue,
      sales: salesProfit,
      salesRevenue,
      corrections,
      generalExpenses,
      writeOffs,
      business,
      marginWorks: marginPercent(works, worksRevenue),
      marginSales: marginPercent(salesProfit, salesRevenue),
      marginBusiness: marginPercent(business, worksRevenue + salesRevenue),
    },
  }
}

/** Зміна відносно попереднього періоду: сума й відсоток (null — якщо раніше було 0). */
export function change(cur: number, prev: number): { amount: number; percent: number | null } {
  return {
    amount: cur - prev,
    percent: prev === 0 ? null : marginPercent(cur - prev, Math.abs(prev)),
  }
}

// ---------------------------------------------------------------------------
// Розбивки й деталізація
// ---------------------------------------------------------------------------

/** Що саме показує панель деталей: фільтр рядків і яку суму брати з кожного. */
export type Measure =
  | 'moneyIn'
  | 'moneyOut'
  | 'stockIn'
  | 'stockOutObjects'
  | 'stockOutSales'
  | 'stockAdjust'
  | 'profit'

export type DetailFilter = {
  kinds?: OpKind[]
  categoryKey?: string
  itemId?: string
  objectId?: string
  /** Лише витрати без об'єкта. */
  generalOnly?: boolean
  /** Лише рядки з об'єктом (витрати на об'єкти). */
  objectOnly?: boolean
  measure: Measure
}

/** Рядки деталізації (нескасовані, у періоді, з ненульовою сумою) і їхня сума. */
export function detailRows(
  ops: readonly Op[],
  p: Period,
  f: DetailFilter,
): { rows: Op[]; total: number } {
  const rows = ops
    .filter(
      (o) =>
        !o.cancelled &&
        inPeriod(o, p) &&
        (!f.kinds || f.kinds.includes(o.kind)) &&
        (f.categoryKey === undefined || o.categoryKey === f.categoryKey) &&
        (f.itemId === undefined || o.itemId === f.itemId) &&
        (f.objectId === undefined || o.objectId === f.objectId) &&
        (!f.generalOnly || o.objectId === null) &&
        (!f.objectOnly || o.objectId !== null) &&
        o[f.measure] !== 0,
    )
    .sort(byNewest)
  return { rows, total: sum(rows, (o) => o[f.measure]) }
}

export function byNewest(a: Op, b: Op): number {
  return b.date.localeCompare(a.date) || b.happenedAt.localeCompare(a.happenedAt)
}

export type Group = {
  key: string
  label: string
  total: number
  /** Частка від підсумку групи 0…1. */
  share: number
  filter: DetailFilter
  /** Для одноразових категорій. */
  oneTime?: boolean
}

/** «Куди пішли гроші»: закупівлі однією групою + категорії витрат (разові — за назвою). */
export function outflowGroups(ops: readonly Op[], p: Period): { groups: Group[]; total: number } {
  const cur = ops.filter((o) => !o.cancelled && inPeriod(o, p) && o.moneyOut !== 0)
  const total = sum(cur, (o) => o.moneyOut)
  const map = new Map<string, Group>()
  for (const o of cur) {
    const isPurchase = o.kind === 'purchase'
    const key = isPurchase ? 'purchases' : (o.categoryKey ?? 'other')
    const g = map.get(key) ?? {
      key,
      label: isPurchase ? 'Закупівлі матеріалів' : (o.categoryName ?? 'Інше'),
      total: 0,
      share: 0,
      filter: isPurchase
        ? { kinds: ['purchase'], measure: 'moneyOut' }
        : { kinds: ['expense'], categoryKey: o.categoryKey ?? undefined, measure: 'moneyOut' },
      oneTime: !isPurchase && o.categoryId === null,
    }
    g.total += o.moneyOut
    map.set(key, g)
  }
  return { groups: withShares([...map.values()], total), total }
}

export type SpendGroup = Group & {
  key: 'purchases' | 'objectExpenses' | 'generalExpenses'
  /** Категорії всередині групи (від більшої суми); для закупівель — порожньо. Σ = total. */
  categories: { name: string; total: number }[]
}

/**
 * «Куди пішли» трьома групами: матеріали на склад (закупівлі), витрати на об'єкти, загальні
 * витрати (без об'єкта). Ті самі рядки, що в `outflowGroups`, лише інше групування: Σ = витрачено.
 */
export function spendGroups(
  ops: readonly Op[],
  p: Period,
): { groups: SpendGroup[]; total: number } {
  const cur = ops.filter((o) => !o.cancelled && inPeriod(o, p) && o.moneyOut !== 0)
  const total = sum(cur, (o) => o.moneyOut)
  const defs: Omit<SpendGroup, 'total' | 'share' | 'categories'>[] = [
    {
      key: 'purchases',
      label: 'Матеріали на склад',
      filter: { kinds: ['purchase'], measure: 'moneyOut' },
    },
    {
      key: 'objectExpenses',
      label: "Витрати на об'єкти",
      filter: { kinds: ['expense'], objectOnly: true, measure: 'moneyOut' },
    },
    {
      key: 'generalExpenses',
      label: 'Загальні витрати',
      filter: { kinds: ['expense'], generalOnly: true, measure: 'moneyOut' },
    },
  ]
  const groups = defs
    .map((d) => {
      const { rows, total: g } = detailRows(ops, p, d.filter)
      const byCat = new Map<string, { name: string; total: number }>()
      if (d.key !== 'purchases')
        for (const o of rows) {
          const k = o.categoryKey ?? 'other'
          const c = byCat.get(k) ?? { name: (o.categoryName ?? '').trim() || 'Інше', total: 0 }
          c.total += o.moneyOut
          byCat.set(k, c)
        }
      return {
        ...d,
        total: g,
        share: total > 0 ? g / total : 0,
        categories: [...byCat.values()].sort(
          (x, y) => y.total - x.total || x.name.localeCompare(y.name, 'uk'),
        ),
      }
    })
    .filter((g) => g.total !== 0)
  return { groups, total }
}

/** Закупівлі за товарами (усередині групи «Закупівлі матеріалів»). */
export function purchaseGroups(ops: readonly Op[], p: Period): Group[] {
  const cur = ops.filter((o) => !o.cancelled && inPeriod(o, p) && o.kind === 'purchase')
  const total = sum(cur, (o) => o.moneyOut)
  const map = new Map<string, Group>()
  for (const o of cur) {
    const key = o.itemId ?? ''
    const g = map.get(key) ?? {
      key,
      label: o.itemName ?? 'Товар',
      total: 0,
      share: 0,
      filter: { kinds: ['purchase'], itemId: key, measure: 'moneyOut' },
    }
    g.total += o.moneyOut
    map.set(key, g)
  }
  return withShares([...map.values()], total)
}

/** Надходження: оплати за об'єкти й продажі матеріалів. */
export function inflowGroups(ops: readonly Op[], p: Period): { groups: Group[]; total: number } {
  const cur = ops.filter((o) => !o.cancelled && inPeriod(o, p) && o.moneyIn !== 0)
  const pay = sum(
    cur.filter((o) => o.kind === 'payment'),
    (o) => o.moneyIn,
  )
  const sale = sum(
    cur.filter((o) => o.kind === 'sale'),
    (o) => o.moneyIn,
  )
  const all: Group[] = [
    {
      key: 'payments',
      label: "Оплати за об'єкти",
      total: pay,
      share: 0,
      filter: { kinds: ['payment'], measure: 'moneyIn' },
    },
    {
      key: 'sales',
      label: 'Продажі матеріалів',
      total: sale,
      share: 0,
      filter: { kinds: ['sale'], measure: 'moneyIn' },
    },
  ]
  const groups = all.filter((g) => g.total !== 0)
  return { groups: withShares(groups, pay + sale), total: pay + sale }
}

function withShares(groups: Group[], total: number): Group[] {
  return groups
    .map((g) => ({ ...g, share: total > 0 ? g.total / total : 0 }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'uk'))
}

export type TopObject = {
  objectId: string
  address: string
  client: string | null
  profit: number
  price: number
  margin: number | null
}

/** Найприбутковіші об'єкти, завершені в періоді (до `limit`). */
export function topObjects(ops: readonly Op[], p: Period, limit = 5): TopObject[] {
  return ops
    .filter((o) => o.kind === 'completion' && inPeriod(o, p))
    .map((o) => ({
      objectId: o.objectId ?? o.id,
      address: o.objectAddress ?? '',
      client: o.party,
      profit: o.profit,
      price: o.revenue,
      margin: marginPercent(o.profit, o.revenue),
    }))
    .sort((a, b) => b.profit - a.profit)
    .slice(0, limit)
}

// ---------------------------------------------------------------------------
// Список «Операції»
// ---------------------------------------------------------------------------

export type Direction = 'all' | 'in' | 'out' | 'none'

export type OpsFilter = {
  search: string
  direction: Direction
  kind: OpKind | 'all'
  /** id об'єкта, 'general' — лише без об'єкта, 'all'. */
  object: string
  /** category_key або 'all'. */
  category: string
  showCancelled: boolean
}

export const EMPTY_OPS_FILTER: OpsFilter = {
  search: '',
  direction: 'all',
  kind: 'all',
  object: 'all',
  category: 'all',
  showCancelled: false,
}

export function directionOf(o: Op): Exclude<Direction, 'all'> {
  if (o.moneyIn !== 0) return 'in'
  if (o.moneyOut !== 0) return 'out'
  return 'none'
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

export function filterOps(ops: readonly Op[], p: Period, f: OpsFilter): Op[] {
  const q = norm(f.search)
  return ops
    .filter(
      (o) =>
        inPeriod(o, p) &&
        (f.showCancelled || !o.cancelled) &&
        (f.direction === 'all' || directionOf(o) === f.direction) &&
        (f.kind === 'all' || o.kind === f.kind) &&
        (f.object === 'all' ||
          (f.object === 'general' ? o.objectId === null : o.objectId === f.object)) &&
        (f.category === 'all' || o.categoryKey === f.category) &&
        (!q ||
          norm(
            [
              o.objectAddress,
              o.party,
              o.categoryName,
              o.itemName,
              o.kind === 'correction' ? '' : o.title,
              o.comment,
              o.cancelReason,
            ]
              .filter(Boolean)
              .join(' '),
          ).includes(q)),
    )
    .sort(byNewest)
}

/** Разом за відфільтрованим списком (лише нескасовані). */
export function opsTotals(ops: readonly Op[]): { in: number; out: number } {
  const active = ops.filter((o) => !o.cancelled)
  return { in: sum(active, (o) => o.moneyIn), out: sum(active, (o) => o.moneyOut) }
}

// ---------------------------------------------------------------------------
// CSV (UTF-8 з BOM, «;», кома в числах, дати дд.мм.рррр)
// ---------------------------------------------------------------------------

export function csvNumber(kopecks: number): string {
  const sign = kopecks < 0 ? '-' : ''
  const abs = Math.abs(kopecks)
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`
}

export function csvDate(d: string): string {
  const [y, m, day] = d.split('-')
  return y && m && day ? `${day}.${m}.${y}` : d
}

function csvCell(v: string): string {
  return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

/** Рядки → текст CSV з BOM (Excel відкриває українську правильно). */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`
}
