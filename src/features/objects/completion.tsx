import { Info, Lock, Package, Pencil } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Section } from '@/components/shared/blocks'
import { ConfirmDialog } from '@/components/shared/form'
import { LayerBar } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { completedObjectMoney, objectMoneyFromSummary } from '@/lib/calc/markup'
import { errorMessage } from '@/lib/errors'
import { kyivDateOf } from '@/lib/calc/corrections'
import { formatDate, formatMoney } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useObjectUsages } from '../stock/api'
import { rowsFromSnapshot, rowsFromUsages } from './markup-way-calc'
import type { ObjectRow, ObjectSummary } from './api'
import { useCompleteObject, useObjectCorrections } from './completion-api'
import { MarginBadge, ObjectMoneyList } from './cost-breakdown'
import { CorrectPriceFlow } from './price-correction'

/**
 * Блок «Фінальний прибуток» завершеного об'єкта. Головне — актуальний прибуток: знімок при
 * завершенні + усі виправлення (ті самі рядки, що у фінансах). Знімок — окремо нижче.
 */
export function FinalResultSection({
  o,
  onShowCorrections,
}: {
  o: ObjectRow
  onShowCorrections?: () => void
}) {
  const corrections = useObjectCorrections(o)
  const [correcting, setCorrecting] = useState(false)
  // назви матеріалів для розкладу «для клієнта» (суми — зі знімка при завершенні)
  const finalUsages = useObjectUsages(o.final_materials ? o.id : undefined)
  const finalNames = new Map(
    (finalUsages.data ?? []).map((u) => [
      u.id,
      { label: u.item?.name ?? 'Матеріал', unit: u.item?.unit?.name ?? '' },
    ]),
  )
  const fixedProfit = toKopecks(o.final_profit)
  // поточні суми = знімок ± виправлення; прибуток = знімок + Σ виправлень (як у фінансах).
  // Загальна сума змінюється лише виправленням самої суми; заробіток на матеріалах — як зафіксовано.
  const m = completedObjectMoney({
    finalPrice: toKopecks(o.final_price),
    finalMaterials: toKopecks(o.final_materials_cost),
    finalExpenses: toKopecks(o.final_expenses_cost),
    finalEarnings:
      (o.final_markup_amount ?? null) === null ? null : toKopecks(o.final_markup_amount),
    fix: corrections.byTarget,
  })
  const snapshotRows = rowsFromSnapshot(o.final_materials, finalNames)
  const price = m.total ?? 0
  const materials = m.materials
  const expenses = m.expenses
  const profit = fixedProfit + corrections.total
  const corrected = corrections.rows.length > 0
  const archived = Boolean(o.archived_at)

  return (
    <Section
      title="Фінальний прибуток"
      trailing={
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" /> завершено{' '}
          {/* київська дата — та сама, за якою прибуток іде у фінанси (v_operations) */}
          {o.completed_at ? formatDate(kyivDateOf(o.completed_at)) : ''}
        </span>
      }
    >
      <div className="grid gap-1 pt-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Money value={profit} size="xl" tone="auto" className="whitespace-normal!" />
          <MarginBadge profit={profit} price={price} />
        </div>
        {corrected && (
          <span className="text-xs text-muted-foreground">з урахуванням виправлень</span>
        )}
      </div>
      <LayerBar price={price} materials={materials} expenses={expenses} className="my-4" />
      <ObjectMoneyList
        objectId={o.id}
        price={price}
        materials={materials}
        expenses={expenses}
        profit={profit}
        profitLabel="Фінальний прибуток"
        showProfit={false}
        earnings={
          (o.final_markup_amount ?? null) === null && snapshotRows.length === 0
            ? null
            : {
                amount: m.earnings,
                rows: snapshotRows,
                materialsPrice: m.materialsPrice,
                materialsBase: toKopecks(o.final_materials_cost),
                workShare: m.workShare,
              }
        }
      />
      {corrected && (
        <div className="mt-4 grid divide-y divide-border/60 rounded-lg bg-muted/40 text-[13px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2.5">
            <span className="text-muted-foreground">При завершенні зафіксовано</span>
            <Money
              value={fixedProfit}
              size="sm"
              className="ml-auto font-normal text-muted-foreground"
            />
          </div>
          <button
            type="button"
            onClick={onShowCorrections}
            className="flex w-full items-center justify-between gap-3 rounded-b-lg px-3 py-2.5 text-left transition-colors hover:bg-muted"
          >
            <span className="grid min-w-0 gap-0.5">
              <span className="text-muted-foreground">Виправлення після завершення</span>
              <span className="text-xs text-muted-foreground">
                {corrections.rows.length} · показати ›
              </span>
            </span>
            <Money
              value={corrections.total}
              size="sm"
              sign="always"
              tone="auto"
              className="font-medium"
            />
          </button>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Зміни після завершення не переписують минулі місяці: кожна йде у «Виправлення завершених
        об'єктів» місяця, коли її зробили.
      </p>
      <div className="mt-3 grid gap-1.5 border-t pt-3">
        {/* помітна, але не головна: обведена кнопка; зміна — лише після окремого підтвердження */}
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          disabled={archived || corrections.isPending}
          onClick={() => setCorrecting(true)}
        >
          <Pencil /> Виправити загальну суму…
        </Button>
        {archived && (
          <p className="text-xs text-muted-foreground">
            Об'єкт в архіві — поверніть його з архіву, щоб виправити вартість.
          </p>
        )}
      </div>
      <CorrectPriceFlow
        o={o}
        open={correcting}
        onOpenChange={setCorrecting}
        actualProfit={profit}
      />
    </Section>
  )
}

/** Список виправлень: дата, що змінилось, ±сума; разом. */
export function CorrectionsSection({ o }: { o: ObjectRow }) {
  const corrections = useObjectCorrections(o)
  if (!o.completed_at) return null
  return (
    <Section
      title="Виправлення після завершення"
      trailing={<Money value={corrections.total} size="sm" sign="always" tone="auto" />}
      flush
    >
      {corrections.rows.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">
          {corrections.isPending ? 'Завантаження…' : 'Змін після завершення не було.'}
        </p>
      ) : (
        <ul className="divide-y">
          {corrections.rows.map((r) => (
            <li key={r.id} className="grid min-w-0 gap-0.5 px-4 py-2.5">
              <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 text-sm font-semibold break-words">{r.title}</span>
                <Money value={r.amount} size="sm" sign="always" tone="auto" className="ml-auto" />
              </span>
              <span className="text-[13px] break-words text-muted-foreground">
                {formatDate(r.kyivDate)} · {r.detail}
                {r.source === 'recost' ? ' (автоматично)' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/**
 * Вікно завершення: роботи, матеріали — кожен зі своїм відсотком націнки (можна змінити тут, до
 * завершення), разом для клієнта, оплати, собівартість і прибуток; нагадування про матеріали.
 * Розрахунок — ті самі правила, що в complete_object (націнка кожного запису до копійки).
 */
export function CompleteObjectDialog({
  open,
  onOpenChange,
  o,
  summary,
  materialsCount,
  onAddMaterials,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  o: ObjectRow
  summary: ObjectSummary | undefined
  materialsCount: number
  onAddMaterials: () => void
}) {
  const complete = useCompleteObject()
  const usages = useObjectUsages(o.id)
  // одна система (міграція 20261215150000): фіксується погоджена загальна сума; матеріали її не
  // змінюють, а заробіток на матеріалах — частина прибутку (розгортається за бажанням)
  const total = toKopecks(o.price)
  const expenses = toKopecks(summary?.expenses_total ?? 0)
  const m = objectMoneyFromSummary({
    total,
    materials: toKopecks(summary?.materials_total ?? 0),
    expenses,
    earnings: toKopecks(summary?.markup_amount ?? 0),
  })
  const materials = m.materials
  const profit = m.profit ?? total - materials - expenses
  const paid = toKopecks(summary?.paid ?? 0)
  const rows = rowsFromUsages(usages.data ?? [])

  const confirm = () =>
    complete.mutate(
      { objectId: o.id },
      {
        onSuccess: () => {
          toast.success("Об'єкт завершено — фінальний прибуток зафіксовано")
          onOpenChange(false)
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    )

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Завершити об'єкт?"
      consequence="результат зафіксується на сьогодні; нових витрат і матеріалів на цей об'єкт не буде, повернення в роботу немає. Пізніше можна виправити загальну суму, суму витрати чи кількість матеріалу — окремою дією, з записом в історію; різниця піде у виправлення місяця, коли її зробили. Оплати, фото й нотатки — як і раніше."
      confirmLabel="Завершити"
      cancelLabel="Ще ні"
      pending={complete.isPending}
      onConfirm={confirm}
    >
      <div className="rounded-xl bg-muted/70 p-3.5">
        <ObjectMoneyList
          objectId={o.id}
          price={total}
          paid={paid}
          materials={materials}
          expenses={expenses}
          profit={profit}
          profitLabel="Фінальний прибуток"
          earnings={
            rows.length === 0
              ? null
              : {
                  amount: m.earnings,
                  materialsPrice: m.materialsPrice,
                  materialsBase: materials,
                  workShare: m.workShare,
                  rows,
                }
          }
        />
      </div>
      <div className="grid gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
        <span className="flex gap-2">
          <Info className="size-4 shrink-0" />
          <span>
            Перевірте матеріали — записано позицій: {materialsCount}, на {formatMoney(materials)}.
            Після завершення нові матеріали додати не можна — лише змінити кількість наявних.
          </span>
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={onAddMaterials}
        >
          <Package /> Додати матеріали
        </Button>
      </div>
    </ConfirmDialog>
  )
}
