/**
 * Деталізація фінансів: рядки `v_operations` за період → групи (об'єкт, товар, категорія, вид)
 * → операції. Лише групування для показу: суми — ті самі поля операцій, що й у `overview()`,
 * тож сума груп завжди дорівнює підсумку, з якого відкрили деталізацію.
 */
import {
  byNewest,
  type DetailFilter,
  detailRows,
  type Measure,
  type Op,
  type OpKind,
  type Period,
} from '@/lib/calc/finance'

export type GroupBy = 'object' | 'item' | 'category' | 'kind'

export type DrillGroup = {
  key: string
  label: string
  total: number
  /** Операції групи — від нових до старих. */
  rows: Op[]
}

export type Drill = {
  title: string
  /** Коротке пояснення під заголовком. */
  hint?: string
  measure: Measure
  /** За якою ознакою групи (для значка групи). */
  by?: GroupBy
  /** Сума зі знаком і кольором (прибуток, його зменшення). */
  signed?: boolean
  /** Не показувати частку групи у % (див. `noShares` в opts). */
  noShares?: boolean
  total: number
  /** Групи, якщо деталізація має проміжний рівень; інакше — одразу `rows`. */
  groups: DrillGroup[] | null
  rows: Op[]
}

const KIND_GROUP: Partial<Record<OpKind, string>> = {
  payment: "Оплати за об'єкти",
  sale: 'Продажі матеріалів',
  purchase: 'Закупівлі матеріалів',
  expense: 'Витрати',
}

function groupKey(o: Op, by: GroupBy): [string, string] {
  switch (by) {
    case 'object':
      return o.objectId ? [o.objectId, o.objectAddress || "Об'єкт"] : ['', "Без об'єкта"]
    case 'item':
      return o.itemId ? [o.itemId, o.itemName || 'Товар'] : ['', o.itemName || 'Без товару']
    case 'category':
      return [o.categoryKey ?? '', o.categoryName || 'Інше']
    case 'kind':
      return o.kind === 'expense'
        ? [`expense:${o.categoryKey ?? ''}`, o.categoryName || 'Інше']
        : [o.kind, KIND_GROUP[o.kind] ?? o.kind]
  }
}

/** Групи за ознакою; від більшої суми (за модулем) до меншої, рівні — за назвою. */
export function groupOps(rows: readonly Op[], by: GroupBy, measure: Measure): DrillGroup[] {
  const map = new Map<string, DrillGroup>()
  for (const o of rows) {
    const [key, label] = groupKey(o, by)
    const g = map.get(key) ?? { key, label, total: 0, rows: [] }
    g.total += o[measure]
    g.rows.push(o)
    map.set(key, g)
  }
  return [...map.values()]
    .map((g) => ({ ...g, rows: [...g.rows].sort(byNewest) }))
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total) || a.label.localeCompare(b.label, 'uk'))
}

/**
 * Деталізація рядка звіту: ті самі рядки, що й підсумок (`detailRows`), згруповані за першою
 * ознакою з `by`, що дає понад одну групу (напр. «вид», а якщо всі — закупівлі, то «товар»).
 * Жодна не дала кількох груп — без проміжного рівня, одразу операції.
 */
export function makeDrill(
  ops: readonly Op[],
  period: Period,
  filter: DetailFilter,
  opts: {
    title: string
    hint?: string
    signed?: boolean
    by?: GroupBy | GroupBy[]
    /** Без часток груп у % (суми з різними знаками — частки від малого підсумку незрозумілі). */
    noShares?: boolean
  },
): Drill {
  const { rows, total } = detailRows(ops, period, filter)
  const order = opts.by === undefined ? [] : Array.isArray(opts.by) ? opts.by : [opts.by]
  let groups: DrillGroup[] | null = null
  let by: GroupBy | undefined
  for (const b of order) {
    const g = groupOps(rows, b, filter.measure)
    if (g.length > 1) {
      groups = g
      by = b
      break
    }
  }
  return {
    title: opts.title,
    hint: opts.hint,
    signed: opts.signed,
    noShares: opts.noShares,
    by,
    measure: filter.measure,
    total,
    groups,
    rows,
  }
}
