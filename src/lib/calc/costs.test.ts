import { describe, expect, it } from 'vitest'
import { type ExpenseLike, groupCosts, type MaterialLike, toCostEntries, toCostRows } from './costs'

const usage = (
  id: string,
  date: string,
  item: string,
  name: string,
  qty: number,
  cost: number,
  cancelled = false,
): MaterialLike => ({
  id,
  date,
  created_at: `${date}T10:00:00Z`,
  item_id: item,
  qty,
  total_cost: cost,
  cancelled_at: cancelled ? '2026-11-20T10:00:00Z' : null,
  item: { name, unit: { name: 'мішок' } },
})
const expense = (
  id: string,
  date: string,
  cat: string | null,
  once: string,
  amount: number,
  cancelled = false,
): ExpenseLike => ({
  id,
  date,
  created_at: `${date}T12:00:00Z`,
  amount,
  category_id: cat,
  category_name: once,
  title: '',
  cancelled_at: cancelled ? '2026-11-20T10:00:00Z' : null,
})
const cats: Record<string, string> = { work: 'Робота', tr: 'Транспорт / паливо' }

const entries = toCostEntries(
  [
    usage('u1', '2026-10-06', 'eps', 'Пінопласт', 320, 24320),
    usage('u2', '2026-10-06', 'glue', 'Клей', 32, 9120),
    usage('u3', '2026-10-12', 'eps', 'Пінопласт', 10, 760, true), // скасовано
  ],
  [
    expense('e1', '2026-10-25', 'work', '', 38000),
    expense('e2', '2026-10-06', 'tr', '', 1800),
    expense('e3', '2026-10-09', null, 'Вивіз сміття ', 900),
    expense('e4', '2026-10-10', null, 'вивіз  сміття', 300),
    expense('e5', '2026-10-11', 'tr', '', 500, true), // скасовано
  ],
  (id) => cats[id],
)

describe('єдиний список витрат об’єкта', () => {
  it('матеріали й інші витрати разом, новіші першими; тип збережено', () => {
    // одна дата — пізніше записане вище (e2 о 12:00 над u1/u2 о 10:00)
    expect(entries.map((e) => e.id)).toEqual(['e1', 'u3', 'e5', 'e4', 'e3', 'e2', 'u1', 'u2'])
    expect(entries[0]).toMatchObject({
      id: 'e1',
      kind: 'expense',
      label: 'Робота',
      amount: 3_800_000,
    })
    const u1 = entries.find((e) => e.id === 'u1')
    expect(u1).toMatchObject({
      kind: 'material',
      label: 'Пінопласт',
      qty: 320,
      unit: 'мішок',
      amount: 2_432_000,
    })
    // дати спадають
    const dates = entries.map((e) => e.date)
    expect([...dates].sort().reverse()).toEqual(dates)
  })
})

describe('деталізація для завершення', () => {
  it('матеріали за товарами; скасовані не входять', () => {
    const m = groupCosts(entries, 'material')
    expect(m.groups.map((g) => [g.label, g.amount, g.qty])).toEqual([
      ['Пінопласт', 2_432_000, 320],
      ['Клей', 912_000, 32],
    ])
    expect(m.total).toBe(3_344_000)
  })

  it('інші витрати за категоріями; разові — за назвою без регістру й зайвих пробілів (назва — з найновішого запису)', () => {
    const x = groupCosts(entries, 'expense')
    expect(x.groups.map((g) => [g.label, g.amount])).toEqual([
      ['Робота', 3_800_000],
      ['Транспорт / паливо', 180_000],
      ['вивіз сміття', 120_000],
    ])
    expect(x.total).toBe(4_100_000)
  })
})

describe("той самий товар на об'єкті кількома записами", () => {
  const entries = toCostEntries(
    [
      usage('u1', '2026-12-04', 'balon', 'Балон', 1.5, 150),
      usage('u2', '2026-12-05', 'balon', 'Балон', 1.5, 174.32),
    ],
    [],
    () => undefined,
  )
  it('у списку — два окремі записи, новіший першим', () => {
    expect(entries.map((e) => [e.id, e.qty])).toEqual([
      ['u2', 1.5],
      ['u1', 1.5],
    ])
  })
  it('група товару — сума кількості й собівартості', () => {
    const { groups, total } = groupCosts(entries, 'material')
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ label: 'Балон', qty: 3, amount: 32_432 })
    expect(total).toBe(32_432)
  })
})

describe('toCostRows — групування матеріалів у списку (лише відображення)', () => {
  const list = (u: MaterialLike[], e: ExpenseLike[] = []) =>
    toCostRows(toCostEntries(u, e, (id) => cats[id]))

  it('2 записи одного товару → одна група: 3 мішок, 324,32 грн, 2 записи, діапазон дат', () => {
    const rows = list([
      usage('u1', '2026-12-04', 'glue', 'Клей', 1.5, 150),
      usage('u2', '2026-12-05', 'glue', 'Клей', 1.5, 174.32),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      type: 'group',
      label: 'Клей',
      qty: 3,
      amount: 32_432,
      from: '2026-12-04',
      to: '2026-12-05',
    })
    if (rows[0]?.type === 'group') expect(rows[0].entries.map((e) => e.id)).toEqual(['u2', 'u1'])
  })

  it('один запис і витрати — звичайні рядки; група на місці найновішого запису', () => {
    const rows = list(
      [
        usage('u1', '2026-12-01', 'glue', 'Клей', 1, 100),
        usage('m1', '2026-12-02', 'mesh', 'Сітка', 1, 50),
        usage('u2', '2026-12-04', 'glue', 'Клей', 1, 100),
      ],
      [expense('e1', '2026-12-03', 'work', '', 300)],
    )
    expect(rows.map((r) => (r.type === 'group' ? `group:${r.label}` : r.entry.id))).toEqual([
      'group:Клей',
      'e1',
      'm1',
    ])
  })

  it('скасовані записи не групуються: кожне скасування — окремий рядок, не в сумі групи', () => {
    const rows = list([
      usage('u1', '2026-12-04', 'glue', 'Клей', 1.5, 150),
      usage('u2', '2026-12-05', 'glue', 'Клей', 1.5, 174.32, true),
      usage('u3', '2026-12-06', 'glue', 'Клей', 2, 200, true),
    ])
    expect(rows.map((r) => (r.type === 'group' ? 'group' : r.entry.id))).toEqual(['u3', 'u2', 'u1'])
    // лише активні 2+ записи товару стають групою
    const two = list([
      usage('u1', '2026-12-04', 'glue', 'Клей', 1.5, 150),
      usage('u2', '2026-12-05', 'glue', 'Клей', 1.5, 174.32),
      usage('u3', '2026-12-06', 'glue', 'Клей', 2, 200, true),
    ])
    expect(two).toHaveLength(2)
    expect(two.find((r) => r.type === 'group')).toMatchObject({ qty: 3, amount: 32_432 })
  })

  it('дробові кількості складаються без похибок', () => {
    const rows = list([
      usage('a', '2026-12-01', 'glue', 'Клей', 0.1, 10),
      usage('b', '2026-12-02', 'glue', 'Клей', 0.2, 20),
    ])
    expect(rows[0]).toMatchObject({ qty: 0.3 })
  })
})
