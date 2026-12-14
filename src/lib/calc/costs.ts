/**
 * Витрати об'єкта для показу: єдиний список (матеріали + інші витрати) і деталізація за групами.
 * Лише групування й сортування наявних записів — суми не перераховуються. Копійки.
 */
import { toKopecks } from '@/lib/money'

export type CostKind = 'material' | 'expense'

/** Рядок єдиного списку витрат об'єкта. */
export type CostEntry = {
  kind: CostKind
  id: string
  date: string
  createdAt: string
  /** Матеріал — назва товару; витрата — категорія (постійна або разова). */
  label: string
  /** Для витрат — «що саме купили». */
  detail: string
  qty: number | null
  unit: string
  amount: number
  /** Матеріал: націнка цього запису, % (`null` — без націнки / старий розрахунок); витрата — `null`. */
  markupPercent: number | null
  /** Матеріал: ціна для клієнта за одиницю, копійки (`null` — спосіб «Відсоток» чи без націнки). */
  clientUnitPrice: number | null
  cancelled: boolean
  /** Ключ групи: товар або категорія. */
  groupKey: string
}

export type MaterialLike = {
  id: string
  date: string
  created_at: string
  item_id: string
  qty: number
  total_cost: number | null
  markup_percent?: number | null
  client_unit_price?: number | null
  cancelled_at: string | null
  item: { name: string; unit: { name: string } | null } | null
}

export type ExpenseLike = {
  id: string
  date: string
  created_at: string
  amount: number
  category_id: string | null
  category_name: string
  title: string
  cancelled_at: string | null
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export function toCostEntries(
  usages: readonly MaterialLike[],
  expenses: readonly ExpenseLike[],
  categoryName: (id: string) => string | undefined,
): CostEntry[] {
  const materials: CostEntry[] = usages.map((u) => ({
    kind: 'material',
    id: u.id,
    date: u.date,
    createdAt: u.created_at,
    label: u.item?.name ?? 'Товар',
    detail: '',
    qty: Number(u.qty),
    unit: u.item?.unit?.name ?? '',
    amount: toKopecks(u.total_cost),
    markupPercent:
      u.markup_percent === null || u.markup_percent === undefined ? null : Number(u.markup_percent),
    clientUnitPrice:
      u.client_unit_price === null || u.client_unit_price === undefined
        ? null
        : toKopecks(u.client_unit_price),
    cancelled: u.cancelled_at !== null,
    groupKey: `item:${u.item_id}`,
  }))
  const others: CostEntry[] = expenses.map((e) => ({
    kind: 'expense',
    id: e.id,
    date: e.date,
    createdAt: e.created_at,
    label: e.category_id
      ? (categoryName(e.category_id) ?? 'Категорія')
      : e.category_name.trim().replace(/\s+/g, ' '),
    detail: e.title,
    qty: null,
    unit: '',
    amount: toKopecks(e.amount),
    markupPercent: null,
    clientUnitPrice: null,
    cancelled: e.cancelled_at !== null,
    groupKey: e.category_id ? `cat:${e.category_id}` : `once:${norm(e.category_name)}`,
  }))
  return [...materials, ...others].sort(newestFirst)
}

/** Новіші першими: ділова дата, потім момент запису. */
export function newestFirst(a: CostEntry, b: CostEntry): number {
  return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
}

export type CostGroup = {
  key: string
  label: string
  amount: number
  qty: number | null
  unit: string
}

/** Деталізація: нескасовані записи одного типу, згруповані (товар / категорія), більші першими. */
export function groupCosts(
  entries: readonly CostEntry[],
  kind: CostKind,
): {
  groups: CostGroup[]
  total: number
} {
  const map = new Map<string, CostGroup>()
  for (const e of entries) {
    if (e.kind !== kind || e.cancelled) continue
    const g = map.get(e.groupKey) ?? {
      key: e.groupKey,
      label: e.label,
      amount: 0,
      qty: kind === 'material' ? 0 : null,
      unit: e.unit,
    }
    g.amount += e.amount
    if (g.qty !== null && e.qty !== null) g.qty += e.qty
    map.set(e.groupKey, g)
  }
  const groups = [...map.values()].sort(
    (a, b) => b.amount - a.amount || a.label.localeCompare(b.label, 'uk'),
  )
  return { groups, total: groups.reduce((s, g) => s + g.amount, 0) }
}

/** Рядок списку «Витрати»: окремий запис або згорнута група записів одного товару. */
export type CostRow =
  | { type: 'entry'; entry: CostEntry }
  | {
      type: 'group'
      key: string
      label: string
      unit: string
      /** Записи групи — лише активні (нескасовані), новіші першими. */
      entries: CostEntry[]
      qty: number
      amount: number
      /** Найраніша й найпізніша ділові дати записів групи. */
      from: string
      to: string
    }

/**
 * Лише ВІДОБРАЖЕННЯ: активні матеріали одного товару, яких у списку 2+, стають однією групою
 * на місці свого найновішого запису; один запис і інші витрати — звичайні рядки. Скасовані записи
 * ніколи не групуються (кожне скасування — окремий рядок) і не входять у підсумок групи.
 * `entries` — уже відфільтровані й відсортовані (новіші першими).
 */
export function toCostRows(entries: readonly CostEntry[]): CostRow[] {
  const grouped = (e: CostEntry) => e.kind === 'material' && !e.cancelled
  const byItem = new Map<string, CostEntry[]>()
  for (const e of entries) {
    if (!grouped(e)) continue
    byItem.set(e.groupKey, [...(byItem.get(e.groupKey) ?? []), e])
  }
  const rows: CostRow[] = []
  const placed = new Set<string>()
  for (const e of entries) {
    const same = grouped(e) ? (byItem.get(e.groupKey) ?? []) : []
    if (same.length < 2) {
      rows.push({ type: 'entry', entry: e })
      continue
    }
    if (placed.has(e.groupKey)) continue
    placed.add(e.groupKey)
    const dates = same.map((x) => x.date).sort()
    rows.push({
      type: 'group',
      key: e.groupKey,
      label: e.label,
      unit: e.unit,
      entries: same,
      qty: Math.round(same.reduce((sum, x) => sum + (x.qty ?? 0), 0) * 1000) / 1000,
      amount: same.reduce((sum, x) => sum + x.amount, 0),
      from: dates[0] ?? e.date,
      to: dates[dates.length - 1] ?? e.date,
    })
  }
  return rows
}
