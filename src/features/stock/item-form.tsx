import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect, TextArea } from '@/components/shared/fields'
import { FormSheet } from '@/components/shared/form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { decimalToInput, parseDecimal } from '@/lib/format'
import { useDictionary } from '../settings/api'
import { type Item, itemGroups, useCreateUnit, useItems, useSaveItem, useStockHistory } from './api'

const optionalDecimal = (decimals: number, message: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || parseDecimal(v, decimals) !== null, message)

const schema = z.object({
  name: z.string().trim().min(1, 'Вкажіть назву').max(200, 'Не більше 200 символів'),
  unit_id: z.string().min(1, 'Виберіть одиницю'),
  group_name: z.string().trim().max(60, 'Не більше 60 символів'),
  min_stock: optionalDecimal(3, 'Число, до 3 знаків після коми, напр. 5 або 2,5'),
  default_sale_price: optionalDecimal(2, 'Сума, напр. 750 або 750,50'),
  notes: z.string().trim().max(2000, 'Не більше 2000 символів'),
})
type Values = z.infer<typeof schema>

const empty: Values = {
  name: '',
  unit_id: '',
  group_name: '',
  min_stock: '',
  default_sale_price: '',
  notes: '',
}

/**
 * Створення / зміна товару. Обов'язкові назва й одиниця; решта — під «Ще дані».
 * Одиниця незмінна після першої закупівлі чи використання.
 */
export function ItemFormSheet({
  open,
  onOpenChange,
  item,
  initialName = '',
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  item?: Item | null
  initialName?: string
  onSaved?: (id: string) => void
}) {
  const save = useSaveItem()
  const createUnit = useCreateUnit()
  const units = useDictionary('units')
  const items = useItems()
  const movements = useStockHistory(item?.id)
  const unitLocked = Boolean(item && (movements.data?.length ?? 0) > 0)
  const [more, setMore] = useState(false)
  const [addingUnit, setAddingUnit] = useState(false)
  const [unitName, setUnitName] = useState('')
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: empty })
  const { reset, setValue } = form

  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const openKey = open ? (item?.id ?? 'new') : null
  if (openKey !== openedFor) {
    setOpenedFor(openKey)
    if (openKey) {
      setMore(
        Boolean(
          item &&
          (item.group_name ||
            item.min_stock !== null ||
            item.notes ||
            item.default_sale_price !== null),
        ),
      )
      setAddingUnit(false)
      setUnitName('')
    }
  }

  const visibleUnits = (units.data ?? []).filter((u) => !u.is_hidden || u.id === item?.unit_id)

  useEffect(() => {
    if (!open) return
    reset(
      item
        ? {
            name: item.name,
            unit_id: item.unit_id,
            group_name: item.group_name,
            min_stock: decimalToInput(item.min_stock),
            default_sale_price: decimalToInput(item.default_sale_price),
            notes: item.notes,
          }
        : { ...empty, name: initialName },
    )
  }, [open, item, initialName, reset])

  const groups = useMemo(() => itemGroups(items.data ?? []), [items.data])

  const addUnit = () => {
    const name = unitName.trim()
    if (!name) return
    const sort = Math.max(0, ...(units.data ?? []).map((u) => u.sort)) + 1
    createUnit.mutate(
      { name, sort },
      {
        onSuccess: (id) => {
          setValue('unit_id', id, { shouldValidate: true })
          setAddingUnit(false)
          setUnitName('')
          toast.success('Одиницю додано')
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    )
  }

  const submit = () =>
    form.handleSubmit((v) =>
      save
        .mutateAsync({
          id: item?.id,
          values: {
            name: v.name,
            unit_id: v.unit_id,
            group_name: v.group_name,
            min_stock: v.min_stock ? parseDecimal(v.min_stock, 3) : null,
            default_sale_price: v.default_sale_price ? parseDecimal(v.default_sale_price, 2) : null,
            notes: v.notes,
          },
        })
        .then(
          (id) => {
            toast.success(item ? 'Товар збережено' : 'Товар додано')
            onSaved?.(id)
            onOpenChange(false)
          },
          (error: unknown) => form.setError('root', { message: errorMessage(error) }),
        ),
    )()

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={item ? 'Змінити товар' : 'Новий товар'}
      footer={
        <>
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button size="lg" disabled={isSubmitting} onClick={() => void submit()}>
            Зберегти
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <FormField label="Назва" htmlFor="item-name" error={errors.name?.message}>
          <Input
            id="item-name"
            autoComplete="off"
            placeholder="напр. Клей для пінопласту 25 кг"
            {...form.register('name')}
            aria-invalid={Boolean(errors.name)}
          />
        </FormField>

        <FormField
          label="Одиниця"
          htmlFor="item-unit"
          error={errors.unit_id?.message}
          hint={unitLocked ? 'Одиницю не можна змінити: товар уже має рух на складі.' : undefined}
        >
          <div className="flex gap-2">
            <NativeSelect
              id="item-unit"
              disabled={unitLocked}
              {...form.register('unit_id')}
              aria-invalid={Boolean(errors.unit_id)}
            >
              <option value="" disabled>
                Виберіть одиницю
              </option>
              {visibleUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </NativeSelect>
            {!unitLocked && !addingUnit && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="shrink-0"
                onClick={() => setAddingUnit(true)}
              >
                + Нова
              </Button>
            )}
          </div>
        </FormField>
        {addingUnit && (
          <div className="flex gap-2">
            <Input
              aria-label="Назва нової одиниці"
              placeholder="напр. відро"
              maxLength={30}
              autoFocus
              value={unitName}
              onChange={(e) => setUnitName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addUnit()
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={!unitName.trim() || createUnit.isPending}
              onClick={addUnit}
            >
              Додати
            </Button>
          </div>
        )}

        {more ? (
          <>
            <FormField label="Група" htmlFor="item-group" error={errors.group_name?.message}>
              <Input
                id="item-group"
                list="item-group-suggestions"
                autoComplete="off"
                placeholder="напр. Клеї"
                {...form.register('group_name')}
              />
              <datalist id="item-group-suggestions">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField
                label="Мінімальний залишок"
                htmlFor="item-min"
                error={errors.min_stock?.message}
                hint="нижче — «Потрібно поповнити»"
              >
                <Input
                  id="item-min"
                  inputMode="decimal"
                  autoComplete="off"
                  {...form.register('min_stock')}
                />
              </FormField>
              <FormField
                label="Ціна продажу, грн"
                htmlFor="item-sale-price"
                error={errors.default_sale_price?.message}
              >
                <Input
                  id="item-sale-price"
                  inputMode="decimal"
                  autoComplete="off"
                  {...form.register('default_sale_price')}
                />
              </FormField>
            </div>
            <FormField label="Нотатки" htmlFor="item-notes" error={errors.notes?.message}>
              <TextArea id="item-notes" {...form.register('notes')} />
            </FormField>
          </>
        ) : (
          <Button type="button" variant="ghost" className="w-fit" onClick={() => setMore(true)}>
            <ChevronDown /> Ще дані: група, мінімум, ціна продажу
          </Button>
        )}

        {errors.root?.message && (
          <p role="alert" className="text-sm text-destructive">
            {errors.root.message}
          </p>
        )}
      </form>
    </FormSheet>
  )
}
