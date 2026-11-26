import { useState } from 'react'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { Button } from '@/components/ui/button'
import { formatQty } from '@/lib/format'
import { useItems } from './api'
import { ItemFormSheet } from './item-form'

/**
 * Вибір товару: активні товари з залишком; «+ Новий товар» — створити й одразу вибрати.
 * `keepId` — товар запису, що змінюється (лишається у списку, навіть якщо в архіві).
 */
export function ItemPicker({
  id,
  value,
  onChange,
  error,
  keepId,
  disabled,
}: {
  id: string
  value: string
  onChange: (id: string) => void
  error?: string
  keepId?: string
  disabled?: boolean
}) {
  const items = useItems()
  const [creating, setCreating] = useState(false)
  const choices = (items.data ?? []).filter((i) => !i.archived_at || i.id === keepId)

  return (
    <>
      <FormField label="Товар" htmlFor={id} error={error}>
        <div className="flex gap-2">
          <NativeSelect
            id={id}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={Boolean(error)}
          >
            <option value="" disabled>
              Виберіть товар
            </option>
            {choices.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} · {formatQty(i.stock_qty)} {i.unit?.name ?? ''}
              </option>
            ))}
          </NativeSelect>
          {!disabled && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="shrink-0"
              onClick={() => setCreating(true)}
            >
              + Новий
            </Button>
          )}
        </div>
      </FormField>
      <ItemFormSheet open={creating} onOpenChange={setCreating} onSaved={onChange} />
    </>
  )
}
