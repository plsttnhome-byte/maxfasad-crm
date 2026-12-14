import {
  csvDate,
  csvNumber,
  type Group,
  type Op,
  type Overview,
  type Period,
  type SpendGroup,
  toCsv,
  type TopObject,
} from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import type { CompletedCosts } from './api'
import { KIND_LABEL, opDetails, opTitle, type UnitLookup } from './labels'
import { periodTitle, periodWords } from './period'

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
    'Склад − (списано)',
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
    csvNumber(-o.stockAdjust),
    csvNumber(o.profit),
    o.cancelled ? 'так' : '',
    o.cancelReason,
  ])
  return { name: `maxfasad-operations-${fileDate(p)}.csv`, text: toCsv([head, ...body]) }
}

/**
 * «Звіт»: підсумки, гроші за групами, склад, прибуток, закінчені об'єкти. Ті самі суми, групи й
 * назви, що в картках «Огляду». «Куди пішли» — три групи (сума групи — у 2-й колонці), категорії
 * групи — у 3-й і 4-й колонках, щоб у Excel сума кожної колонки не рахувала гроші двічі.
 */
export function reportCsv(args: {
  period: Period
  cur: Overview
  inflow: Group[]
  spend: SpendGroup[]
  top: TopObject[]
  /** Розклад закінчених об'єктів (матеріали, витрати); немає — колонки порожні. */
  costs?: ReadonlyMap<string, CompletedCosts>
}): { name: string; text: string } {
  const { period, cur, inflow, spend, top, costs } = args
  const words = periodWords(period)
  const line = (label: string, a: number) => [label, csvNumber(a)]
  const earned = cur.profit.works + cur.profit.sales + cur.profit.corrections
  const rows: string[][] = [
    ['Звіт MaxFasad', periodTitle(period)],
    ['Період', `${csvDate(period.from)} – ${csvDate(period.to)}`],
    ['Примітка', HISTORY_NOTE],
    [],
    ['Підсумок', 'Сума'],
    line('Прибуток бізнесу', cur.profit.business),
    line('Надійшло грошей', cur.money.in),
    line('Витрачено грошей', cur.money.out),
    line(`${words.span} (надійшло − витрачено)`, cur.money.net),
    ['Маржинальність бізнесу', formatPercent(cur.profit.marginBusiness)],
    [],
    ['Звідки надійшли гроші', 'Сума'],
    ...inflow.map((g) => line(g.label, g.total)),
    line('Разом надійшло', cur.money.in),
    [],
    ['Куди пішли гроші', 'Сума', 'Категорія', 'Сума категорії'],
    ...spend.flatMap((g) => [
      line(g.label, g.total),
      ...g.categories.map((c) => ['', '', c.name, csvNumber(c.total)]),
    ]),
    line('Разом витрачено', cur.money.out),
    [],
    ['Склад (за собівартістю)', 'Сума'],
    line('На початок', cur.stock.start),
    line('Закуплено', cur.stock.bought),
    line("Пішло на об'єкти", cur.stock.toObjects),
    line('Продано (собівартість)', cur.stock.sold),
    line('Списано зі складу', -cur.stock.adjusted),
    line('На кінець', cur.stock.end),
    [],
    ['Прибуток', 'Сума'],
    line("Закінчені об'єкти", cur.profit.works),
    line('Продажі матеріалів', cur.profit.sales),
    line("Виправлення завершених об'єктів", cur.profit.corrections),
    line('Заробив на роботах і продажах', earned),
    line('Загальні витрати', -cur.profit.generalExpenses),
    line('Списання зі складу', cur.profit.writeOffs),
    line('Прибуток бізнесу', cur.profit.business),
    ['Маржа робіт', formatPercent(cur.profit.marginWorks)],
    ['Маржа продажів', formatPercent(cur.profit.marginSales)],
    ['Маржинальність бізнесу', formatPercent(cur.profit.marginBusiness)],
  ]
  if (top.length > 0) {
    rows.push(
      [],
      [
        "Закінчені об'єкти",
        'Ціна',
        'Матеріали',
        "Витрати на об'єкт",
        'Прибуток',
        'Маржа',
        'Заробіток на матеріалах (уже в прибутку)',
      ],
    )
    for (const t of top) {
      const c = costs?.get(t.objectId)
      rows.push([
        t.address,
        csvNumber(t.price),
        c ? csvNumber(c.materials) : '',
        c ? csvNumber(c.expenses) : '',
        csvNumber(t.profit),
        formatPercent(t.margin),
        c ? csvNumber(c.markup) : '',
      ])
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
