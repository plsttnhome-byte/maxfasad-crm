import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect, TextArea } from '@/components/shared/fields'
import { FormSheet } from '@/components/shared/form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { decimalToInput, parseDecimal } from '@/lib/format'
import { useDictionary } from '../settings/api'
import {
  cleanName,
  type Item,
  itemGroups,
  resolveGroupName,
  sameName,
  useCreateUnit,
  useItems,
  useSaveItem,
  useStockHistory,
} from './api'

const optionalDecimal = (decimals: number, message: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || parseDecimal(v, decimals) !== null, message)

/**
 * Одиниця й група — або вибір зі списку, або нова назва (взаємовиключно):
 * `*_mode` каже, яке з двох значень діє; інше при перемиканні скидається.
 */
const schema = z
  .object({
    name: z.string().trim().min(1, 'Вкажіть назву').max(200, 'Не більше 200 символів'),
    unit_mode: z.enum(['list', 'new']),
    unit_id: z.string(),
    new_unit: z.string().max(30, 'Не більше 30 символів'),
    group_mode: z.enum(['list', 'new']),
    group_name: z.string(),
    new_group: z.string().max(60, 'Не більше 60 символів'),
    min_stock: optionalDecimal(3, 'Число, до 3 знаків після коми, напр. 5 або 2,5'),
    default_sale_price: optionalDecimal(2, 'Сума, напр. 750 або 750,50'),
    notes: z.string().trim().max(2000, 'Не більше 2000 символів'),
  })
  .superRefine((v, ctx) => {
    if (v.unit_mode === 'list' && !v.unit_id) {
      ctx.addIssue({ code: 'custom', path: ['unit_id'], message: 'Виберіть одиницю' })
    }
    if (v.unit_mode === 'new' && !cleanName(v.new_unit)) {
      ctx.addIssue({ code: 'custom', path: ['new_unit'], message: 'Вкажіть назву нової одиниці' })
    }
    if (v.group_mode === 'new' && !cleanName(v.new_group)) {
      ctx.addIssue({ code: 'custom', path: ['new_group'], message: 'Вкажіть назву нової групи' })
    }
  })
type Values = z.infer<typeof schema>

const empty: Values = {
  name: '',
  unit_mode: 'list',
  unit_id: '',
  new_unit: '',
  group_mode: 'list',
  group_name: '',
  new_group: '',
  min_stock: '',
  default_sale_price: '',
  notes: '',
}

/**
 * Створення / зміна товару — усі поля одразу. Обов'язкові назва й одиниця.
 * Нова одиниця чи група створюється разом зі збереженням товару.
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
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: empty })
  const { reset, setValue, control, clearErrors } = form
  const [unitMode, groupMode] = useWatch({ control, name: ['unit_mode', 'group_mode'] })
  const [saving, setSaving] = useState(false)

  const visibleUnits = (units.data ?? []).filter((u) => !u.is_hidden || u.id === item?.unit_id)
  const groups = useMemo(() => itemGroups(items.data ?? []), [items.data])
  // поточна група товару — завжди серед варіантів, навіть поки список ще вантажиться
  const current = item?.group_name.trim() ?? ''
  const groupOptions = current && !groups.includes(current) ? [...groups, current] : groups

  useEffect(() => {
    if (!open) return
    reset(
      item
        ? {
            ...empty,
            name: item.name,
            unit_id: item.unit_id,
            group_name: item.group_name.trim(),
            min_stock: decimalToInput(item.min_stock),
            default_sale_price: decimalToInput(item.default_sale_price),
            notes: item.notes,
          }
        : { ...empty, name: initialName },
    )
  }, [open, item, initialName, reset])

  // Перемикання «зі списку» ↔ «нова»: інше значення скидається, щоб не передавати два.
  const setUnitMode = (mode: Values['unit_mode']) => {
    setValue('unit_mode', mode)
    setValue('unit_id', '')
    setValue('new_unit', '')
    clearErrors(['unit_id', 'new_unit'])
  }
  const setGroupMode = (mode: Values['group_mode']) => {
    setValue('group_mode', mode)
    setValue('group_name', '')
    setValue('new_group', '')
    clearErrors(['new_group'])
  }

  /** Id одиниці: вибраної або нової (наявна з такою ж назвою не дублюється). */
  const resolveUnit = async (v: Values): Promise<string | null> => {
    if (v.unit_mode === 'list') return v.unit_id
    const name = cleanName(v.new_unit)
    const same = (units.data ?? []).find((u) => sameName(u.name, name))
    if (same && !same.is_hidden) return same.id
    if (same) {
      form.setError('new_unit', {
        message: `Одиниця «${same.name}» схована в Налаштуваннях — поверніть її там або вкажіть іншу назву`,
      })
      return null
    }
    const sort = Math.max(0, ...(units.data ?? []).map((u) => u.sort)) + 1
    return createUnit.mutateAsync({ name, sort })
  }

  const submit = () =>
    form.handleSubmit(async (v) => {
      setSaving(true)
      try {
        const unitId = await resolveUnit(v)
        if (!unitId) return
        const group = v.group_mode === 'new' ? resolveGroupName(v.new_group, groups) : v.group_name
        const id = await save.mutateAsync({
          id: item?.id,
          values: {
            name: v.name,
            unit_id: unitId,
            group_name: group,
            min_stock: v.min_stock ? parseDecimal(v.min_stock, 3) : null,
            default_sale_price: v.default_sale_price ? parseDecimal(v.default_sale_price, 2) : null,
            notes: v.notes,
          },
        })
        toast.success(item ? 'Товар збережено' : 'Товар додано')
        onSaved?.(id)
        onOpenChange(false)
      } catch (error) {
        form.setError('root', { message: errorMessage(error) })
      } finally {
        setSaving(false)
      }
    })()

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      error={errors.root?.message}
      open={open}
      onOpenChange={onOpenChange}
      title={item ? 'Змінити товар' : 'Новий товар'}
      footer={
        <>
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button size="lg" disabled={isSubmitting || saving} onClick={() => void submit()}>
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

        {unitMode === 'list' ? (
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
              {!unitLocked && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="shrink-0"
                  onClick={() => setUnitMode('new')}
                >
                  + Нова
                </Button>
              )}
            </div>
          </FormField>
        ) : (
          <FormField
            label="Нова одиниця"
            htmlFor="item-new-unit"
            error={errors.new_unit?.message}
            hint="Створиться разом із товаром."
          >
            <div className="flex gap-2">
              <Input
                id="item-new-unit"
                placeholder="напр. відро"
                maxLength={30}
                autoComplete="off"
                autoFocus
                {...form.register('new_unit')}
                aria-invalid={Boolean(errors.new_unit)}
              />
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="shrink-0"
                onClick={() => setUnitMode('list')}
              >
                Зі списку
              </Button>
            </div>
          </FormField>
        )}

        {groupMode === 'list' ? (
          <FormField label="Група" htmlFor="item-group" hint="Необов'язково.">
            <div className="flex gap-2">
              <NativeSelect id="item-group" {...form.register('group_name')}>
                <option value="">Без групи</option>
                {groupOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </NativeSelect>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="shrink-0"
                onClick={() => setGroupMode('new')}
              >
                + Нова
              </Button>
            </div>
          </FormField>
        ) : (
          <FormField
            label="Нова група"
            htmlFor="item-new-group"
            error={errors.new_group?.message}
            hint="Якщо така група вже є — товар потрапить у неї."
          >
            <div className="flex gap-2">
              <Input
                id="item-new-group"
                placeholder="напр. Клеї"
                maxLength={60}
                autoComplete="off"
                autoFocus
                {...form.register('new_group')}
                aria-invalid={Boolean(errors.new_group)}
              />
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="shrink-0"
                onClick={() => setGroupMode('list')}
              >
                Зі списку
              </Button>
            </div>
          </FormField>
        )}

        {/* спільні рядки сітки: підписи, поля й підказки на одній лінії, навіть коли
            один підпис переноситься */}
        <div className="grid grid-cols-2 grid-rows-[auto_auto_auto] gap-x-3 gap-y-1.5 border-t pt-4">
          <FormField
            className="row-span-3 grid-rows-subgrid"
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
            className="row-span-3 grid-rows-subgrid"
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
      </form>
    </FormSheet>
  )
}
