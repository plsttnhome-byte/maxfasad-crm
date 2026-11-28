import {
  csvDate,
  csvNumber,
  type Group,
  type Op,
  type Overview,
  type Period,
  toCsv,
  type TopObject,
} from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { KIND_LABEL, opDetails, opTitle, type UnitLookup } from './labels'
import { periodTitle } from './period'

export const HISTORY_NOTE =
  'Суми за минулі періоди враховують пізніші зміни й скасування операцій — за датою самої операції.'

const fileDate = (p: Period) =>
  p.from.slice(0, 7) === p.to.slice(0, 7) ? p.from.slice(0, 7) : `${p.from}_${p.to}`

/** «Операції»: поточний фільтр, усі колонки сум. */
export function operationsCsv(
  rows: readonly Op[],
  p: Period,
  units?: UnitLookup,
): { name: string; text: string } {
  const head = [
    'Дата',
    'Тип',
    'Операція',
    'Деталі',
    "Об'єкт",
    'Категорія',
    'Надійшло',
    'Витрачено',
    'Склад +',
    "Склад − (на об'єкти)",
    'Склад − (продано)',
    'Прибуток',
    'Скасовано',
    'Причина скасування',
  ]
  const body = rows.map((o) => [
    csvDate(o.date),
    KIND_LABEL[o.kind],
    opTitle(o),
    opDetails(o, units),
    o.objectAddress ?? '',
    o.categoryName ?? '',
    csvNumber(o.moneyIn),
    csvNumber(o.moneyOut),
    csvNumber(o.stockIn),
    csvNumber(o.stockOutObjects),
    csvNumber(o.stockOutSales),
    csvNumber(o.profit),
    o.cancelled ? 'так' : '',
    o.cancelReason,
  ])
  return { name: `maxfasad-operations-${fileDate(p)}.csv`, text: toCsv([head, ...body]) }
}

/** «Звіт»: підсумки, гроші за групами, склад, прибуток, найприбутковіші об'єкти. */
export function reportCsv(args: {
  period: Period
  prev: Period
  cur: Overview
  before: Overview
  inflow: Group[]
  outflow: Group[]
  top: TopObject[]
}): { name: string; text: string } {
  const { period, prev, cur, before, inflow, outflow, top } = args
  const line = (label: string, a: number, b?: number) =>
    b === undefined ? [label, csvNumber(a)] : [label, csvNumber(a), csvNumber(b)]
  const rows: string[][] = [
    ['Звіт MaxFasad', periodTitle(period)],
    ['Період', `${csvDate(period.from)} – ${csvDate(period.to)}`],
    ['Примітка', HISTORY_NOTE],
    [],
    ['Підсумок', 'Сума', `Попередній період (${csvDate(prev.from)} – ${csvDate(prev.to)})`],
    line('Прибуток бізнесу', cur.profit.business, before.profit.business),
    line('Надійшло грошей', cur.money.in, before.money.in),
    line('Витрачено грошей', cur.money.out, before.money.out),
    [
      'Маржинальність бізнесу',
      formatPercent(cur.profit.marginBusiness),
      formatPercent(before.profit.marginBusiness),
    ],
    [],
    ['Надійшло', 'Сума'],
    ...inflow.map((g) => line(g.label, g.total)),
    line('Разом надійшло', cur.money.in),
    [],
    ['Куди пішли гроші', 'Сума'],
    ...outflow.map((g) => line(g.label, g.total)),
    line('Разом витрачено', cur.money.out),
    line('Різниця (надійшло − витрачено)', cur.money.net),
    [],
    ['Склад (за собівартістю)', 'Сума'],
    line('На початок', cur.stock.start),
    line('Закуплено', cur.stock.bought),
    line("Пішло на об'єкти", cur.stock.toObjects),
    line('Продано', cur.stock.sold),
    line('На кінець', cur.stock.end),
    [],
    ['Прибуток', 'Сума'],
    line("З робіт (завершені об'єкти)", cur.profit.works),
    line('З продажів', cur.profit.sales),
    line("Виправлення завершених об'єктів", cur.profit.corrections),
    line('Загальні витрати', -cur.profit.generalExpenses),
    line('Прибуток бізнесу', cur.profit.business),
    ['Маржа робіт', formatPercent(cur.profit.marginWorks)],
    ['Маржа продажів', formatPercent(cur.profit.marginSales)],
    ['Маржинальність бізнесу', formatPercent(cur.profit.marginBusiness)],
  ]
  if (top.length > 0) {
    rows.push([], ["Найприбутковіші об'єкти", 'Прибуток', 'Вартість робіт', 'Маржа'])
    for (const t of top) {
      rows.push([t.address, csvNumber(t.profit), csvNumber(t.price), formatPercent(t.margin)])
    }
  }
  return { name: `maxfasad-report-${fileDate(period)}.csv`, text: toCsv(rows) }
}

/** Зберегти файл засобами браузера. */
export function downloadCsv({ name, text }: { name: string; text: string }) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
