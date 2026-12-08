import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  ChevronRight,
  HandCoins,
  type LucideIcon,
  Receipt,
  ShoppingCart,
  Truck,
  Wallet,
} from 'lucide-react'
import { RoundingNote } from '@/components/shared/money'
import {
  type Group,
  inflowGroups,
  type Op,
  type Overview,
  type Period,
  type SpendGroup,
  spendGroups,
} from '@/lib/calc/finance'
import { formatPercent } from '@/lib/calc/layers'
import { formatSignedMoney } from '@/lib/format'
import { EmptyRow, IconChip, Panel, ReportRow, RowGroup, type Tone, TotalRow } from './cards'
import { categoryList, periodWords } from './period'
import type { OpenDrill } from './profit-card'

const share = (g: Group) => formatPercent(Math.round(g.share * 1000) / 10)

const GROUP_ICON: Record<string, LucideIcon> = {
  payments: HandCoins,
  sales: ShoppingCart,
  purchases: Truck,
  objectExpenses: Building2,
  generalExpenses: Receipt,
}

/** Підпис групи «Куди пішли»: частка, з чого складається, коли потрапляє в прибуток. */
function spendHint(g: SpendGroup): string {
  const cats = categoryList(g.categories.map((c) => c.name))
  if (g.key === 'purchases')
    return `${share(g)} · закупівлі; у прибуток — коли матеріал використають на закінченому об'єкті`
  if (g.key === 'objectExpenses')
    return `${share(g)}${cats ? ` · ${cats}` : ''}; у прибуток — у результаті об'єкта`
  return `${share(g)}${cats ? ` · ${cats}` : ''}; ті самі, що в «Прибутку»`
}

/**
 * Плитка «Надійшло» / «Витрачено» (відкриває групи). Обидві плитки однакові за будовою:
 * рядок значка й назви фіксованої висоти, під ним сума — тож суми стоять на одному рівні.
 */
function Tile({
  icon,
  tone,
  label,
  value,
  onOpen,
}: {
  icon: LucideIcon
  tone: Tone
  label: string
  value: number
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card px-2.5 py-3 text-left shadow-xs transition-colors outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring active:bg-muted sm:p-4"
    >
      <span className="flex h-8 items-center gap-1 sm:gap-2">
        <IconChip icon={icon} tone={tone} size="sm" />
        <span className="min-w-0 flex-1 truncate text-[13px] leading-tight font-semibold sm:text-sm">
          {label}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </span>
      <TileAmount value={value} />
    </button>
  )
}

/**
 * Сума плитки в один рядок, що завжди вміщається в ширину плитки (дві плитки поруч на 360 px):
 * розмір шрифту — не більший за звичайний (18 px, від sm — 24 px) і не більший, ніж дозволяє ширина
 * плитки для цієї кількості знаків (`cqi` — ширина контейнера). «грн» — трохи дрібніше.
 */
function TileAmount({ value }: { value: number }) {
  const text = formatSignedMoney(value)
  const amount = text.endsWith(UNIT) ? text.slice(0, -UNIT.length) : text
  const unit = amount === text ? '' : UNIT
  // ширина рядка в em (шрифт сум, виміряно): цифра 0,77, пробіл 0,25, знак 0,62; « грн» 2,37 — шрифтом
  // 0,7; +5 % запасу, щоб сума не торкалась краю
  const chars = [...amount].reduce(
    (w, ch) => w + (/\d/.test(ch) ? 0.77 : /\s/.test(ch) ? 0.25 : 0.62),
    0,
  )
  const em = (chars + (unit ? 2.37 * 0.7 : 0)) * 1.05
  return (
    <span className="@container block w-full min-w-0">
      <span
        className="num block font-display leading-none font-semibold whitespace-nowrap [--amount-max:1.125rem] sm:[--amount-max:1.5rem]"
        style={{ fontSize: `min(var(--amount-max), calc(100cqi / ${em.toFixed(2)}))` }}
      >
        {amount}
        {unit && <span className="text-[0.7em]">{unit}</span>}
      </span>
    </span>
  )
}

const UNIT = ' грн'

/**
 * Гроші: що фактично надійшло й витрачено за період, різниця «за місяць» і з чого це складається.
 * Не залишок на рахунку: CRM не веде кас і рахунків. Закупівля — гроші на склад (у прибуток — коли
 * використано чи продано).
 */
export function MoneyCard({
  ops,
  period,
  cur,
  openDrill,
}: {
  ops: readonly Op[]
  period: Period
  cur: Overview
  openDrill: OpenDrill
}) {
  const words = periodWords(period)
  const inflow = inflowGroups(ops, period)
  const spend = spendGroups(ops, period)

  const openIn = () =>
    openDrill(
      { measure: 'moneyIn' },
      {
        title: 'Надійшло грошей',
        hint: "Оплати за об'єкти й гроші, отримані за продажі.",
        by: ['kind', 'object'],
      },
    )
  const openOut = () =>
    openDrill(
      { measure: 'moneyOut' },
      {
        title: 'Витрачено грошей',
        hint: 'Закупівлі матеріалів і витрати за категоріями.',
        by: ['kind', 'item', 'object'],
      },
    )
  const openGroup = (g: Group) => {
    if (g.key === 'payments')
      return openDrill(g.filter, {
        title: g.label,
        hint: "Оплати за кожним об'єктом.",
        by: 'object',
      })
    if (g.key === 'sales') return openDrill(g.filter, { title: g.label })
    if (g.key === 'purchases')
      return openDrill(g.filter, {
        title: g.label,
        hint: 'Гроші на склад. У прибуток матеріал іде, коли його використали або продали.',
        by: 'item',
      })
    if (g.key === 'objectExpenses')
      return openDrill(g.filter, {
        title: g.label,
        hint: "Входять у прибуток свого об'єкта, коли його завершать.",
        by: ['category', 'object'],
      })
    return openDrill(g.filter, {
      title: g.label,
      hint: "Витрати без об'єкта. Зменшують прибуток місяця.",
      by: ['category', 'object'],
    })
  }

  return (
    <Panel title={`Гроші ${words.for}`} label="Гроші" icon={Wallet} subtitle="фактичний рух">
      <div className="grid grid-cols-2 gap-2.5">
        <Tile
          icon={ArrowDownLeft}
          tone="positive"
          label="Надійшло"
          value={cur.money.in}
          onOpen={openIn}
        />
        <Tile
          icon={ArrowUpRight}
          tone="out"
          label="Витрачено"
          value={cur.money.out}
          onOpen={openOut}
        />
      </div>
      <TotalRow
        label={words.span}
        value={cur.money.net}
        tone="auto"
        sign="always"
        className="mt-3"
      />

      <RowGroup title="Звідки надійшли">
        {inflow.groups.length === 0 ? (
          <EmptyRow>Надходжень не було.</EmptyRow>
        ) : (
          inflow.groups.map((g) => (
            <ReportRow
              key={g.key}
              icon={GROUP_ICON[g.key] ?? HandCoins}
              chip="positive"
              label={g.label}
              hint={`${share(g)} надходжень`}
              value={g.total}
              bar={g.share}
              barClassName="bg-positive"
              onClick={() => openGroup(g)}
            />
          ))
        )}
      </RowGroup>
      <RoundingNote parts={inflow.groups.map((g) => g.total)} total={cur.money.in} />

      <RowGroup title="Куди пішли">
        {spend.groups.length === 0 ? (
          <EmptyRow>Витрат не було.</EmptyRow>
        ) : (
          spend.groups.map((g) => (
            <ReportRow
              key={g.key}
              icon={GROUP_ICON[g.key] ?? Receipt}
              chip="out"
              label={g.label}
              hint={spendHint(g)}
              value={g.total}
              bar={g.share}
              barClassName="bg-ochre"
              onClick={() => openGroup(g)}
            />
          ))
        )}
      </RowGroup>
      <RoundingNote parts={spend.groups.map((g) => g.total)} total={cur.money.out} />
    </Panel>
  )
}
