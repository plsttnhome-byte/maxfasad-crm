import { CalendarDays, Minus, Package, PackageX, Plus } from 'lucide-react'
import { Money, RoundingNote } from '@/components/shared/money'
import type { Overview, Period } from '@/lib/calc/finance'
import { formatDate, todayKyiv } from '@/lib/format'
import { Hero, Panel, ReportRow, RowGroup } from './cards'
import type { OpenDrill } from './profit-card'

/**
 * Склад за собівартістю: вартість залишків на кінець періоду (або на сьогодні) і як вона
 * змінилась. «Продано» — собівартість проданого, не виручка (виручка — у «Грошах»).
 */
export function StockCard({
  cur,
  period,
  openDrill,
}: {
  cur: Overview
  period: Period
  openDrill: OpenDrill
}) {
  const s = cur.stock
  const today = todayKyiv()
  const endsToday = period.to >= today
  return (
    <Panel title="Склад" icon={Package} subtitle="за собівартістю">
      <Hero
        label={
          endsToday
            ? `Вартість залишків на сьогодні, ${formatDate(today)}`
            : `Вартість залишків на ${formatDate(period.to)}`
        }
      >
        <Money value={s.end} size="xl" className="whitespace-nowrap" />
      </Hero>

      <RowGroup title="Як змінилась за період">
        <ReportRow
          icon={CalendarDays}
          label="На початок"
          hint={formatDate(period.from)}
          value={s.start}
        />
        <ReportRow
          icon={Plus}
          chip="positive"
          label="Закуплено"
          hint="ті самі гроші, що «Закупівлі» в «Грошах»"
          value={s.bought}
          sign="always"
          onClick={() =>
            openDrill(
              { kinds: ['purchase'], measure: 'stockIn' },
              { title: 'Закуплено на склад', by: 'item' },
            )
          }
        />
        <ReportRow
          icon={Minus}
          label="Пішло на об'єкти"
          hint="використано на об'єктах"
          value={-s.toObjects}
          onClick={() =>
            openDrill(
              { kinds: ['usage'], measure: 'stockOutObjects' },
              {
                title: "Пішло на об'єкти",
                hint: "Собівартість матеріалів, використаних на об'єктах.",
                by: ['object', 'item'],
              },
            )
          }
        />
        <ReportRow
          icon={Minus}
          label="Продано"
          hint="за собівартістю, не за ціною продажу"
          value={-s.sold}
          onClick={() =>
            openDrill(
              { kinds: ['sale'], measure: 'stockOutSales' },
              {
                title: 'Продано зі складу',
                hint: 'Собівартість проданих матеріалів. Гроші за продажі — у «Грошах».',
              },
            )
          }
        />
        <ReportRow
          icon={PackageX}
          chip="negative"
          label="Списано зі складу"
          hint="втрачений чи зіпсований матеріал"
          value={s.adjusted}
          tone={s.adjusted < 0 ? 'negative' : 'neutral'}
          onClick={() =>
            openDrill(
              { kinds: ['adjustment'], measure: 'stockAdjust' },
              {
                title: 'Списано зі складу',
                hint: 'Вартість списаного матеріалу. Гроші не рухались.',
                by: 'item',
              },
            )
          }
        />
      </RowGroup>
      <RoundingNote parts={[s.start, s.bought, -s.toObjects, -s.sold, s.adjusted]} total={s.end} />
    </Panel>
  )
}
