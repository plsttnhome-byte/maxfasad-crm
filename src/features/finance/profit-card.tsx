import {
  ArrowRightLeft,
  Building2,
  PackageX,
  Receipt,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react'
import { Money, RoundingNote } from '@/components/shared/money'
import type { DetailFilter, Overview, Period, TopObject } from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { formatCount, formatMoney } from '@/lib/format'
import { useCompletedCosts } from './api'
import { Chip, Hero, Panel, ReportRow, RowGroup, TotalRow } from './cards'
import type { GroupBy } from './drill'
import { categoryList, periodWords } from './period'

export type OpenDrill = (
  filter: DetailFilter,
  opts: {
    title: string
    hint?: string
    signed?: boolean
    by?: GroupBy | GroupBy[]
    /** Без часток груп у % (суми з різними знаками — частки від малого підсумку незрозумілі). */
    noShares?: boolean
  },
) => void

const OBJECTS = { one: "об'єкт", few: "об'єкти", many: "об'єктів" }

/** Сума без «грн» для речення «96 800 − матеріали 35 720 − …». */
const bare = (kopecks: number) => formatMoney(kopecks).replace(/ грн$/, '')

/**
 * Підпис «Закінчених об'єктів»: ціна − матеріали − витрати на об'єкт і маржа; для одного об'єкта —
 * з адресою, для кількох — разом. Поки розклад вантажиться — кількість і маржа.
 */
function useWorksHint(objects: readonly TopObject[], cur: Overview): string {
  const costs = useCompletedCosts(
    objects.map((o) => o.objectId),
    true,
  )
  const p = cur.profit
  const margin = `маржа ${formatPercent(p.marginWorks)}`
  if (objects.length === 0) return 'рахується після завершення · у періоді не завершено'
  const head = objects.length === 1 ? objects[0]!.address : formatCount(objects.length, OBJECTS)
  if (!costs.data) return `${head} · ${margin}`
  let materials = 0
  let expenses = 0
  let markup = 0
  for (const o of objects) {
    const c = costs.data.get(o.objectId)
    materials += c?.materials ?? 0
    expenses += c?.expenses ?? 0
    markup += c?.markup ?? 0
  }
  const on = objects.length === 1 ? "на об'єкт" : "на об'єкти"
  // заробіток на матеріалах уже в прибутку — лише пояснення, не окремий доданок
  const ofMarkup = markup !== 0 ? ` · заробіток на матеріалах ${bare(markup)} (уже в прибутку)` : ''
  return `${head}: ${bare(p.worksRevenue)} − матеріали ${bare(materials)} − витрати ${on} ${bare(expenses)} · ${margin}${ofMarkup}`
}

/**
 * Прибуток за період: велика сума й маржа; нижче — що принесло прибуток (з проміжним «Заробив на
 * роботах і продажах») і що його зменшило. Кожен рядок відкриває лише свою деталізацію.
 */
export function ProfitCard({
  cur,
  period,
  completed,
  generalCategories,
  onWorks,
  openDrill,
}: {
  cur: Overview
  period: Period
  completed: readonly TopObject[]
  /** Категорії загальних витрат (від більшої суми) — для підпису. */
  generalCategories: readonly string[]
  onWorks: () => void
  openDrill: OpenDrill
}) {
  const p = cur.profit
  const words = periodWords(period)
  const worksHint = useWorksHint(completed, cur)
  const earned = p.works + p.sales + p.corrections
  const cats = categoryList(generalCategories)
  return (
    <Panel title={`Прибуток ${words.for}`} label="Прибуток бізнесу" icon={TrendingUp}>
      <Hero label={`Прибуток ${words.span.toLowerCase()}`}>
        <Money value={p.business} size="xl" sign="auto" tone="auto" className="whitespace-nowrap" />
        <Chip>маржа {formatPercent(p.marginBusiness)}</Chip>
      </Hero>

      <RowGroup title="Що принесло прибуток">
        <ReportRow
          icon={Building2}
          chip="positive"
          label="Закінчені об'єкти"
          hint={worksHint}
          value={p.works}
          sign="always"
          tone="auto"
          onClick={onWorks}
        />
        <ReportRow
          icon={ShoppingCart}
          chip="positive"
          label="Продажі матеріалів"
          hint={
            p.salesRevenue !== 0
              ? `отримали ${formatMoney(p.salesRevenue)}, собівартість ${formatMoney(p.salesRevenue - p.sales)}`
              : 'продажів не було'
          }
          value={p.sales}
          sign="always"
          tone="auto"
          onClick={() =>
            openDrill(
              { kinds: ['sale'], measure: 'profit' },
              {
                title: 'Прибуток з продажів',
                hint: 'Отримано мінус собівартість за FIFO.',
                signed: true,
              },
            )
          }
        />
        {p.corrections !== 0 && (
          <ReportRow
            icon={ArrowRightLeft}
            chip={p.corrections > 0 ? 'positive' : 'negative'}
            label="Виправлення завершених об'єктів"
            hint="зміни сум після завершення"
            value={p.corrections}
            sign="always"
            tone="auto"
            onClick={() =>
              openDrill(
                { kinds: ['correction'], measure: 'profit' },
                {
                  title: "Виправлення завершених об'єктів",
                  hint: 'Зміни сум після завершення — у місяці, коли їх зробили.',
                  signed: true,
                  by: 'object',
                  noShares: true,
                },
              )
            }
          />
        )}
      </RowGroup>
      <TotalRow
        label="Заробив на роботах і продажах"
        value={earned}
        tone="auto"
        sign="always"
        className="mt-3"
      />

      <RowGroup title="Що зменшило прибуток">
        <ReportRow
          icon={Receipt}
          chip="negative"
          label="Загальні витрати"
          hint={`${cats ? `${cats} — ` : ''}ті самі витрати, що у «Витрачено»`}
          value={-p.generalExpenses}
          sign="auto"
          tone={p.generalExpenses > 0 ? 'negative' : 'neutral'}
          onClick={() =>
            openDrill(
              { kinds: ['expense'], generalOnly: true, measure: 'moneyOut' },
              {
                title: 'Загальні витрати',
                hint: "Витрати без об'єкта. Витрати на об'єкт входять у прибуток об'єкта.",
                by: ['category', 'object'],
              },
            )
          }
        />
        {p.writeOffs !== 0 && (
          <ReportRow
            icon={PackageX}
            chip="negative"
            label="Списання зі складу"
            hint={`зіпсований матеріал · гроші ${words.inThis} не рухались`}
            value={p.writeOffs}
            sign="auto"
            tone="negative"
            onClick={() =>
              openDrill(
                { kinds: ['adjustment'], measure: 'profit' },
                {
                  title: 'Списання зі складу',
                  hint: 'Вартість списаного матеріалу. Гроші не рухались — це втрата матеріалу.',
                  signed: true,
                  by: 'item',
                },
              )
            }
          />
        )}
      </RowGroup>

      <div className="mt-auto">
        <TotalRow label={`Прибуток ${words.for}`} value={p.business} tone="auto" />
        <RoundingNote
          parts={[p.works, p.sales, p.corrections, -p.generalExpenses, p.writeOffs]}
          total={p.business}
        />
      </div>
    </Panel>
  )
}
