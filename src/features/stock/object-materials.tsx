import { Package, Plus } from 'lucide-react'
import { useState } from 'react'
import { ListRow, Section, StatusPill } from '@/components/shared/blocks'
import { Money } from '@/components/shared/money'
import { ListSkeleton } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { formatDate, formatQty } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { type StockRow, useObjectUsages, usageToRow } from './api'
import { StockRecordSheet } from './record-sheet'
import { UsageFormSheet } from './usage-form'

/** Вкладка «Матеріали» об'єкта: що використано зі складу і за якою собівартістю. */
export function ObjectMaterialsSection({
  objectId,
  objectAddress,
  disabled,
}: {
  objectId: string
  objectAddress: string
  /** Архівний / завершений об'єкт: нових записів немає. */
  disabled?: boolean
}) {
  const usages = useObjectUsages(objectId)
  const [adding, setAdding] = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)
  const [opened, setOpened] = useState<StockRow | null>(null)

  const all = usages.data ?? []
  const active = all.filter((u) => !u.cancelled_at)
  const total = active.reduce((s, u) => s + toKopecks(u.total_cost), 0)
  const cancelledCount = all.length - active.length
  const visible = showCancelled ? all : active

  return (
    <Section
      title="Матеріали зі складу"
      flush
      trailing={
        <>
          <Money value={total} size="sm" />
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)} disabled={disabled}>
            <Plus /> Матеріали
          </Button>
        </>
      }
    >
      {usages.isPending ? (
        <div className="p-4 pt-1">
          <ListSkeleton rows={2} />
        </div>
      ) : visible.length > 0 ? (
        <div className="divide-y">
          {visible.map((u) => (
            <ListRow
              key={u.id}
              icon={Package}
              onClick={() => setOpened(usageToRow(u, objectAddress))}
              title={
                <span className="flex flex-wrap items-center gap-x-2">
                  {u.item?.name}
                  {u.cancelled_at && <StatusPill tone="muted">Скасовано</StatusPill>}
                </span>
              }
              subtitle={[
                `${formatQty(u.qty)} ${u.item?.unit?.name ?? ''}`,
                formatDate(u.date),
                u.comment,
              ]
                .filter(Boolean)
                .join(' · ')}
              trailing={
                <Money
                  value={toKopecks(u.total_cost)}
                  className={u.cancelled_at ? 'text-muted-foreground line-through' : undefined}
                />
              }
            />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-4 text-sm text-muted-foreground">
          Матеріалів ще не записано. Записуйте фактичну кількість — один товар, один запис.
        </p>
      )}
      {cancelledCount > 0 && (
        <div className="border-t px-4 py-2">
          <Button variant="ghost" size="sm" onClick={() => setShowCancelled((v) => !v)}>
            {showCancelled ? 'Сховати скасовані' : `Показати скасовані (${cancelledCount})`}
          </Button>
        </div>
      )}
      <UsageFormSheet open={adding} onOpenChange={setAdding} objectId={objectId} />
      <StockRecordSheet record={opened} onClose={() => setOpened(null)} />
    </Section>
  )
}
