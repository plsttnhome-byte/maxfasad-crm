import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowDown, ArrowUp, PenLine, Trash2 } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField } from '@/components/shared/fields'
import { AmountInput, ChipGroup, FormSheet } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { estimateLineKopecks } from '@/lib/calc/estimate'
import { errorMessage } from '@/lib/errors'
import { decimalToInput, parseDecimal, parseMoney } from '@/lib/format'
import { kopecksToInput, toHryvnias, toKopecks } from '@/lib/money'
import { cn } from '@/lib/utils'
import { useDictionary } from '../settings/api'
import { useItems } from '../stock/api'
import { ItemPicker } from '../stock/item-picker'
import {
  type EstimateLine,
  type EstimateLineInput,
  useDeleteEstimateLine,
  useMoveEstimateLine,
  useSaveEstimateLine,
} from './api'
import type { EstimateSection } from '@/lib/calc/estimate'

const ONE_TIME = 'one-time'

const TITLES: Record<EstimateSection, { add: string; edit: string }> = {
  client: { add: 'Рядок для клієнта', edit: 'Змінити рядок' },
  material: { add: 'Матеріал у план', edit: 'Змінити матеріал' },
  expense: { add: 'Витрата в план', edit: 'Змінити витрату' },
}

const schema = z.object({
  name: z.string().trim().max(200, 'Не більше 200 символів'),
  unit: z.string().trim().max(30, 'Не більше 30 символів'),
  qty: z.string().trim(),
  price: z.string().trim(),
  item_id: z.string(),
  category_id: z.string(),
  amount: z.string().trim(),
})
type Values = z.infer<typeof schema>

const empty: Values = {
  name: '',
  unit: '',
  qty: '',
  price: '',
  item_id: '',
  category_id: '',
  amount: '',
}

/** Перевірка за частиною кошторису; повертає помилки полів або готовий рядок для бази. */
function validate(
  section: EstimateSection,
  v: Values,
): { errors: Partial<Record<keyof Values, string>> } | { input: EstimateLineInput } {
  const errors: Partial<Record<keyof Values, string>> = {}
  const qty = parseDecimal(v.qty, 3)
  if (section !== 'expense' && (qty === null || Number(qty) <= 0)) {
    errors.qty = 'Вкажіть кількість більшу за 0, до 3 знаків після коми'
  }
  if (section === 'client') {
    if (!v.name) errors.name = 'Вкажіть назву роботи чи матеріалу'
    const price = parseMoney(v.price)
    if (price === null) errors.price = 'Вкажіть ціну, напр. 340 або 340,50'
    if (Object.keys(errors).length) return { errors }
    return {
      input: {
        section,
        name: v.name,
        unit: v.unit,
        qty,
        price: toHryvnias(price ?? 0),
        item_id: null,
        category_id: null,
        amount: null,
      },
    }
  }
  if (section === 'material') {
    if (!v.item_id) errors.item_id = 'Виберіть товар'
    const price = parseDecimal(v.price, 4)
    if (price === null) errors.price = 'Вкажіть ціну за одиницю, до 4 знаків після коми'
    if (Object.keys(errors).length) return { errors }
    return {
      input: {
        section,
        name: '',
        unit: '',
        qty,
        price,
        item_id: v.item_id,
        category_id: null,
        amount: null,
      },
    }
  }
  const oneTime = v.category_id === ONE_TIME
  if (!v.category_id) errors.category_id = 'Виберіть категорію або разову назву'
  if (oneTime && !v.name) errors.name = 'Вкажіть разову назву'
  if (oneTime && v.name.length > 60) errors.name = 'Не більше 60 символів'
  const amount = parseMoney(v.amount)
  if (amount === null || amount <= 0) errors.amount = 'Вкажіть суму більшу за 0'
  if (Object.keys(errors).length) return { errors }
  return {
    input: {
      section,
      name: oneTime ? v.name : '',
      unit: '',
      qty: null,
      price: null,
      item_id: null,
      category_id: oneTime ? null : v.category_id,
      amount: toHryvnias(amount ?? 0),
    },
  }
}

/**
 * Рядок кошторису: для клієнта (назва, од., кількість, ціна), матеріал (товар × кількість × ціна
 * зі складу), витрата (категорія або разова назва + сума). Зміна — та сама форма; є «Видалити»
 * (кошторис — план, а не операція) і «Вище / Нижче».
 */
export function EstimateLineSheet({
  open,
  onOpenChange,
  objectId,
  section,
  line,
  sectionLines,
  sort,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  objectId: string
  section: EstimateSection
  line?: EstimateLine | null
  /** Рядки цієї частини в поточному порядку (для «Вище / Нижче»). */
  sectionLines: readonly EstimateLine[]
  sort: number
}) {
  const save = useSaveEstimateLine()
  const remove = useDeleteEstimateLine()
  const move = useMoveEstimateLine()
  const items = useItems()
  const units = useDictionary('units')
  const categories = useDictionary('expense_categories')

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: empty })
  const { reset, control, setValue, setError } = form

  useEffect(() => {
    if (!open) return
    reset(
      line
        ? {
            name: line.name,
            unit: line.unit,
            qty: decimalToInput(line.qty),
            price:
              line.section === 'client'
                ? kopecksToInput(toKopecks(line.price))
                : decimalToInput(line.price),
            item_id: line.item_id ?? '',
            category_id: line.section === 'expense' ? (line.category_id ?? ONE_TIME) : '',
            amount: line.section === 'expense' ? kopecksToInput(toKopecks(line.amount)) : '',
          }
        : empty,
    )
  }, [open, line, reset])

  const [qtyValue, priceValue, itemValue, categoryValue] = useWatch({
    control,
    name: ['qty', 'price', 'item_id', 'category_id'],
  })
  const item = (items.data ?? []).find((i) => i.id === itemValue)

  // Матеріал: ціна підставляється з поточної собівартості складу під час вибору товару
  const pickItem = (id: string) => {
    setValue('item_id', id, { shouldValidate: true })
    const picked = (items.data ?? []).find((i) => i.id === id)
    setValue('price', picked?.avg_cost === null || !picked ? '' : decimalToInput(picked.avg_cost))
  }

  const qty = parseDecimal(qtyValue, 3)
  const priceForCalc =
    section === 'client'
      ? (() => {
          const k = parseMoney(priceValue)
          return k === null ? null : toHryvnias(k)
        })()
      : parseDecimal(priceValue, 4)
  const amountK = section === 'expense' ? 0 : estimateLineKopecks(qty, priceForCalc)

  const categoryOptions = useMemo(
    () =>
      (categories.data ?? [])
        .filter((c) => !c.is_hidden || c.id === line?.category_id)
        .map((c) => ({ value: c.id, label: c.name })),
    [categories.data, line?.category_id],
  )
  const oneTime = categoryValue === ONE_TIME

  const submit = (addAnother: boolean) =>
    form.handleSubmit((v) => {
      const result = validate(section, v)
      if ('errors' in result) {
        for (const [field, message] of Object.entries(result.errors)) {
          setError(field as keyof Values, { message })
        }
        return
      }
      return save.mutateAsync({ id: line?.id, objectId, sort, values: result.input }).then(
        () => {
          toast.success(line ? 'Рядок змінено' : 'Рядок додано')
          if (addAnother) reset(empty)
          else onOpenChange(false)
        },
        (error: unknown) => setError('root', { message: errorMessage(error) }),
      )
    })()

  const index = line ? sectionLines.findIndex((l) => l.id === line.id) : -1
  const moveBy = (step: -1 | 1) => {
    if (!line) return
    move.mutate(
      { ordered: sectionLines, id: line.id, step },
      { onError: (e) => toast.error(errorMessage(e)) },
    )
  }
  const deleteLine = () => {
    if (!line) return
    remove.mutate(line.id, {
      onSuccess: () => {
        toast.success('Рядок видалено')
        onOpenChange(false)
      },
      onError: (e) => setError('root', { message: errorMessage(e) }),
    })
  }

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={line ? TITLES[section].edit : TITLES[section].add}
      footer={
        line ? (
          <>
            <Button variant="outline" size="lg" disabled={remove.isPending} onClick={deleteLine}>
              <Trash2 /> Видалити
            </Button>
            <Button size="lg" disabled={isSubmitting} onClick={() => void submit(false)}>
              Зберегти
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              size="lg"
              disabled={isSubmitting}
              onClick={() => void submit(true)}
            >
              Зберегти й додати ще
            </Button>
            <Button size="lg" disabled={isSubmitting} onClick={() => void submit(false)}>
              Зберегти
            </Button>
          </>
        )
      }
    >
      <form
        className="grid grid-cols-[minmax(0,1fr)] gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        {section === 'client' && (
          <>
            <FormField label="Назва" htmlFor="estimate-name" error={errors.name?.message}>
              <Input
                id="estimate-name"
                autoComplete="off"
                placeholder="напр. Утеплення фасаду 100 мм"
                {...form.register('name')}
                aria-invalid={Boolean(errors.name)}
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Кількість" htmlFor="estimate-qty" error={errors.qty?.message}>
                <Input
                  id="estimate-qty"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  {...form.register('qty')}
                  aria-invalid={Boolean(errors.qty)}
                />
              </FormField>
              <FormField label="Одиниця" htmlFor="estimate-unit" error={errors.unit?.message}>
                <Input
                  id="estimate-unit"
                  list="estimate-unit-suggestions"
                  autoComplete="off"
                  placeholder="м²"
                  {...form.register('unit')}
                />
                <datalist id="estimate-unit-suggestions">
                  {(units.data ?? [])
                    .filter((u) => !u.is_hidden)
                    .map((u) => (
                      <option key={u.id} value={u.name} />
                    ))}
                </datalist>
              </FormField>
            </div>
            <AmountInput
              id="estimate-price"
              label="Ціна за одиницю"
              invalid={Boolean(errors.price)}
              {...form.register('price')}
            />
            {errors.price?.message && (
              <p role="alert" className="-mt-2 text-sm text-destructive">
                {errors.price.message}
              </p>
            )}
          </>
        )}

        {section === 'material' && (
          <>
            <ItemPicker
              id="estimate-item"
              value={itemValue}
              onChange={pickItem}
              error={errors.item_id?.message}
              keepId={line?.item_id ?? undefined}
            />
            <div className="grid grid-cols-2 gap-3">
              <FormField
                label={`Кількість${item?.unit?.name ? `, ${item.unit.name}` : ''}`}
                htmlFor="estimate-qty"
                error={errors.qty?.message}
              >
                <Input
                  id="estimate-qty"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  {...form.register('qty')}
                  aria-invalid={Boolean(errors.qty)}
                />
              </FormField>
              <FormField
                label="Ціна за од., грн"
                htmlFor="estimate-price"
                error={errors.price?.message}
                hint={
                  item && item.avg_cost === null
                    ? 'Товар ще не закуповували — вкажіть ціну'
                    : 'з собівартості складу'
                }
              >
                <Input
                  id="estimate-price"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  {...form.register('price')}
                  aria-invalid={Boolean(errors.price)}
                />
              </FormField>
            </div>
          </>
        )}

        {section === 'expense' && (
          <>
            <div className="grid gap-1.5">
              <ChipGroup
                label="Категорія"
                options={categoryOptions}
                value={categoryValue || null}
                onChange={(id) => setValue('category_id', id, { shouldValidate: true })}
                extra={
                  <button
                    type="button"
                    aria-pressed={oneTime}
                    onClick={() => setValue('category_id', ONE_TIME, { shouldValidate: true })}
                    className={cn(
                      'inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-dashed px-3.5 text-sm font-medium transition-colors',
                      oneTime
                        ? 'border-solid border-foreground bg-foreground text-primary-foreground'
                        : 'border-input text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <PenLine className="size-4" /> Разова назва
                  </button>
                }
              />
              {errors.category_id?.message && (
                <p role="alert" className="text-sm text-destructive">
                  {errors.category_id.message}
                </p>
              )}
            </div>
            {oneTime && (
              <FormField
                label="Разова категорія"
                htmlFor="estimate-one-time"
                error={errors.name?.message}
                hint="Порівнюється з фактом за назвою (великі й малі літери, зайві пробіли не важливі)."
              >
                <Input
                  id="estimate-one-time"
                  autoComplete="off"
                  maxLength={60}
                  placeholder="напр. Риштування"
                  {...form.register('name')}
                  aria-invalid={Boolean(errors.name)}
                />
              </FormField>
            )}
            <AmountInput
              id="estimate-amount"
              label="Сума"
              invalid={Boolean(errors.amount)}
              {...form.register('amount')}
            />
            {errors.amount?.message && (
              <p role="alert" className="-mt-2 text-sm text-destructive">
                {errors.amount.message}
              </p>
            )}
          </>
        )}

        {section !== 'expense' && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/70 p-3.5 text-[13px]">
            <span>Сума рядка</span>
            <Money value={amountK} size="sm" />
          </div>
        )}

        {line && sectionLines.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-muted-foreground">Порядок</span>
            <Button
              type="button"
              variant="outline"
              disabled={index <= 0 || move.isPending}
              onClick={() => moveBy(-1)}
            >
              <ArrowUp /> Вище
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={index < 0 || index >= sectionLines.length - 1 || move.isPending}
              onClick={() => moveBy(1)}
            >
              <ArrowDown /> Нижче
            </Button>
          </div>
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
