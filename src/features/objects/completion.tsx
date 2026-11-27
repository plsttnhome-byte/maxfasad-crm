import { Info, Lock, Package } from 'lucide-react'
import { toast } from 'sonner'
import { Section } from '@/components/shared/blocks'
import { ConfirmDialog } from '@/components/shared/form'
import { LayerBar, LayerLegend } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { formatPercent, marginPercent } from '@/lib/calc/layers'
import { errorMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import type { ObjectRow, ObjectSummary } from './api'
import { useCompleteObject, useObjectCorrections } from './completion-api'

/** Блок «Фінальний прибуток 🔒» завершеного об'єкта + рядок виправлень. */
export function FinalResultSection({
  o,
  onShowCorrections,
}: {
  o: ObjectRow
  onShowCorrections?: () => void
}) {
  const corrections = useObjectCorrections(o)
  const price = toKopecks(o.final_price)
  const materials = toKopecks(o.final_materials_cost)
  const expenses = toKopecks(o.final_expenses_cost)
  const profit = toKopecks(o.final_profit)
  return (
    <Section
      title="Фінальний прибуток"
      trailing={
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" /> зафіксовано{' '}
          {o.completed_at ? formatDate(o.completed_at.slice(0, 10)) : ''}
        </span>
      }
    >
      <div className="grid gap-1">
        <Money value={profit} size="xl" tone="auto" className="whitespace-normal!" />
        <span className="text-sm text-muted-foreground">
          з вартості робіт <Money value={price} size="sm" className="text-foreground" />
        </span>
      </div>
      <LayerBar price={price} materials={materials} expenses={expenses} className="my-3" />
      <LayerLegend price={price} materials={materials} expenses={expenses} />
      {corrections.rows.length > 0 && (
        <button
          type="button"
          onClick={onShowCorrections}
          className="mt-3 flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-lg bg-muted/70 px-3 py-2 text-left text-sm transition-colors hover:bg-muted"
        >
          <span>
            Виправлення після завершення{' '}
            <span className="text-xs text-muted-foreground">
              · {corrections.rows.length} · показати
            </span>
          </span>
          <Money
            value={corrections.total}
            size="sm"
            sign="always"
            tone="auto"
            className="ml-auto"
          />
        </button>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Фінальний прибуток не змінюється. Зміни сум після завершення йдуть у «Виправлення завершених
        об'єктів» місяця, коли їх зробили.
      </p>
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
                {r.source === 'recost' ? ' (перерахунок)' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/** Вікно завершення: підсумок, нагадування про матеріали, «+ Додати матеріали». */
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
  const price = toKopecks(o.price)
  const materials = toKopecks(summary?.materials_total ?? 0)
  const expenses = toKopecks(summary?.expenses_total ?? 0)
  const profit = price - materials - expenses
  const paid = toKopecks(summary?.paid ?? 0)
  const left = price - paid

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Завершити об'єкт?"
      consequence="фінальний прибуток зафіксується назавжди; нових витрат і матеріалів на цей об'єкт не буде, повернення в роботу немає. Оплати, фото й нотатки — як і раніше."
      confirmLabel="Завершити"
      cancelLabel="Ще ні"
      pending={complete.isPending}
      onConfirm={() =>
        complete.mutate(o.id, {
          onSuccess: () => {
            toast.success("Об'єкт завершено — фінальний прибуток зафіксовано")
            onOpenChange(false)
          },
          onError: (e) => toast.error(errorMessage(e)),
        })
      }
    >
      <dl className="grid gap-1.5 rounded-xl bg-muted/70 p-3.5 text-sm">
        <div className="flex justify-between gap-3">
          <dt>Вартість робіт</dt>
          <dd>
            <Money value={price} size="sm" />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Матеріали зі складу</dt>
          <dd>
            <Money value={materials} size="sm" className="font-normal" />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>Інші витрати</dt>
          <dd>
            <Money value={expenses} size="sm" className="font-normal" />
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-t pt-1.5 font-semibold">
          <dt>
            Фінальний прибуток{' '}
            <span className="text-xs font-medium text-muted-foreground">
              маржа {formatPercent(marginPercent(profit, price))}
            </span>
          </dt>
          <dd className="ml-auto">
            <Money value={profit} tone="auto" />
          </dd>
        </div>
        <div className="flex justify-between gap-3 border-t pt-1.5">
          <dt>Отримано оплат</dt>
          <dd>
            <Money value={paid} size="sm" className="font-normal" />
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt>{left < 0 ? 'Переплата' : 'Залишилось отримати'}</dt>
          <dd>
            <Money
              value={Math.abs(left)}
              size="sm"
              className={left !== 0 ? 'text-ochre-ink' : ''}
            />
          </dd>
        </div>
      </dl>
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
