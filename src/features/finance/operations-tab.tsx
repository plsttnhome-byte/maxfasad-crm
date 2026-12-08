import { Download, Info } from 'lucide-react'
import { useState } from 'react'
import { Section } from '@/components/shared/blocks'
import { FormField, NativeSelect, SearchField } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { ErrorState } from '@/components/shared/page'
import { CancelledBlock, PagedRows } from '@/components/shared/paged-history'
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

/**
 * Єдиний список операцій: пошук і фільтри — на весь період; активні по 10 із «Показати ще»;
 * скасовані — окремим згорнутим блоком унизу (у суми не входять; у CSV — лише коли блок розгорнуто).
 */
export function OperationsTab({ period }: { period: Period }) {
  const ops = useOperations(period.from, period.to)
  const units = useUnitLookup()
  const [f, setF] = useState<OpsFilter>(EMPTY_OPS_FILTER)
  const [cancelledOpen, setCancelledOpen] = useState(false)
  const set = <K extends keyof OpsFilter>(k: K, v: OpsFilter[K]) => setF((x) => ({ ...x, [k]: v }))

  if (ops.isError) {
    return <ErrorState message={errorMessage(ops.error)} onRetry={() => void ops.refetch()} />
  }
  const all = ops.data ?? []
  const matching = filterOps(all, period, { ...f, showCancelled: true })
  const rows = matching.filter((o) => !o.cancelled)
  const cancelled = matching.filter((o) => o.cancelled)
  const totals = opsTotals(rows)
  const resetKey = JSON.stringify([period, f])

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
    <div className="grid gap-4">
      <section
        aria-label="Пошук і фільтри"
        className="grid gap-3 rounded-2xl border bg-card p-3 shadow-sm sm:p-4"
      >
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
            <Button variant="ghost" size="sm" onClick={() => setF(EMPTY_OPS_FILTER)}>
              Скинути фільтри
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={rows.length === 0}
            onClick={() =>
              downloadCsv(operationsCsv(cancelledOpen ? matching : rows, period, units))
            }
          >
            <Download /> CSV
          </Button>
        </div>
      </section>

      <Section
        flush
        className="overflow-hidden rounded-2xl shadow-sm"
        title={`Операцій: ${rows.length}`}
      >
        <div className="flex flex-wrap gap-1.5 border-b px-4 pb-3 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-positive-soft px-2.5 py-1 text-positive">
            надійшло <Money value={totals.in} size="sm" className="text-xs" />
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-ochre-soft px-2.5 py-1 text-ochre-ink">
            витрачено <Money value={totals.out} size="sm" className="text-xs" />
          </span>
        </div>
        {ops.isPending ? (
          <OperationList rows={[]} isPending empty="" />
        ) : (
          <>
            <PagedRows
              rows={rows}
              resetKey={resetKey}
              inset
              empty={
                <p className="px-4 py-4 text-sm text-muted-foreground">
                  {filtered
                    ? 'За цими фільтрами операцій немає.'
                    : cancelled.length > 0
                      ? 'У цьому періоді активних операцій немає.'
                      : 'У цьому періоді операцій немає.'}
                </p>
              }
            >
              {(list) => <OperationList rows={list} empty="" />}
            </PagedRows>
            <CancelledBlock
              rows={cancelled}
              resetKey={resetKey}
              inset
              open={cancelledOpen}
              onOpenChange={setCancelledOpen}
            >
              {(list) => <OperationList rows={list} empty="" />}
            </CancelledBlock>
          </>
        )}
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
