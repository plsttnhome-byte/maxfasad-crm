import { Download, Info } from 'lucide-react'
import { useState } from 'react'
import { Section } from '@/components/shared/blocks'
import { FormField, NativeSelect, SearchField } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { ErrorState } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import {
  type Direction,
  EMPTY_OPS_FILTER,
  filterOps,
  OP_KINDS,
  type OpKind,
  type OpsFilter,
  opsTotals,
  type Period,
} from '@/lib/calc/finance'
import { errorMessage } from '@/lib/errors'
import { useOperations, useUnitLookup } from './api'
import { downloadCsv, HISTORY_NOTE, operationsCsv } from './csv'
import { KIND_LABEL } from './labels'
import { OperationList } from './operation-list'

const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'all', label: 'Усі' },
  { value: 'in', label: 'Надійшло' },
  { value: 'out', label: 'Витрачено' },
  { value: 'none', label: 'Без руху грошей' },
]

/** Єдиний список операцій: пошук, фільтри, скасовані за перемикачем, CSV. */
export function OperationsTab({ period }: { period: Period }) {
  const ops = useOperations(period.from, period.to)
  const units = useUnitLookup()
  const [f, setF] = useState<OpsFilter>(EMPTY_OPS_FILTER)
  const set = <K extends keyof OpsFilter>(k: K, v: OpsFilter[K]) => setF((x) => ({ ...x, [k]: v }))

  if (ops.isError) {
    return <ErrorState message={errorMessage(ops.error)} onRetry={() => void ops.refetch()} />
  }
  const all = ops.data ?? []
  const rows = filterOps(all, period, f)
  const totals = opsTotals(rows)
  const cancelledCount = filterOps(all, period, { ...f, showCancelled: true }).filter(
    (o) => o.cancelled,
  ).length

  // варіанти фільтрів — лише ті, що є в періоді
  const objects = new Map<string, string>()
  const categories = new Map<string, string>()
  for (const o of all) {
    if (o.objectId) objects.set(o.objectId, o.objectAddress ?? '')
    if (o.categoryKey) categories.set(o.categoryKey, o.categoryName ?? '')
  }
  const byName = (a: [string, string], b: [string, string]) => a[1].localeCompare(b[1], 'uk')
  const filtered =
    f.search !== '' ||
    f.direction !== 'all' ||
    f.kind !== 'all' ||
    f.object !== 'all' ||
    f.category !== 'all'

  return (
    <div className="grid gap-3">
      <SearchField
        label="Пошук операцій"
        placeholder="Об'єкт, клієнт, товар, категорія, коментар"
        value={f.search}
        onChange={(v) => set('search', v)}
      />
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <FormField label="Напрям" htmlFor="ops-direction">
          <NativeSelect
            id="ops-direction"
            value={f.direction}
            onChange={(e) => set('direction', e.target.value as Direction)}
          >
            {DIRECTIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Тип" htmlFor="ops-kind">
          <NativeSelect
            id="ops-kind"
            value={f.kind}
            onChange={(e) => set('kind', e.target.value as OpKind | 'all')}
          >
            <option value="all">Усі типи</option>
            {OP_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Об'єкт" htmlFor="ops-object">
          <NativeSelect
            id="ops-object"
            value={f.object}
            onChange={(e) => set('object', e.target.value)}
          >
            <option value="all">Усі</option>
            <option value="general">Лише загальні (без об'єкта)</option>
            {[...objects].sort(byName).map(([id, address]) => (
              <option key={id} value={id}>
                {address}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Категорія" htmlFor="ops-category">
          <NativeSelect
            id="ops-category"
            value={f.category}
            onChange={(e) => set('category', e.target.value)}
          >
            <option value="all">Усі</option>
            {[...categories].sort(byName).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setF({ ...EMPTY_OPS_FILTER, showCancelled: f.showCancelled })}
          >
            Скинути фільтри
          </Button>
        )}
        {(cancelledCount > 0 || f.showCancelled) && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={f.showCancelled}
            onClick={() => set('showCancelled', !f.showCancelled)}
          >
            {f.showCancelled ? 'Сховати скасовані' : `Показати скасовані (${cancelledCount})`}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={rows.length === 0}
          onClick={() => downloadCsv(operationsCsv(rows, period, units))}
        >
          <Download /> CSV
        </Button>
      </div>

      <Section
        flush
        title={`Операцій: ${rows.length}`}
        trailing={
          <span className="flex flex-wrap justify-end gap-x-3 text-xs">
            <span>
              надійшло <Money value={totals.in} size="sm" className="text-positive" />
            </span>
            <span>
              витрачено <Money value={totals.out} size="sm" />
            </span>
          </span>
        }
      >
        <OperationList
          rows={rows}
          isPending={ops.isPending}
          empty={filtered ? 'За цими фільтрами операцій немає.' : 'У цьому періоді операцій немає.'}
        />
      </Section>
      <p className="flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" />
        <span>
          {HISTORY_NOTE} «Без руху грошей» — використання матеріалів, завершення об'єктів і
          виправлення: вони змінюють склад або прибуток, але не гроші. Скасовані операції не входять
          у суми.
        </span>
      </p>
    </div>
  )
}
