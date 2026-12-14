import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { AmountInput, ChipGroup, FormSheet, ImpactNote } from '@/components/shared/form'
import { LayerBar } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { formatDate, parseMoney, todayKyiv } from '@/lib/format'
import { kopecksToInput, toHryvnias, toKopecks } from '@/lib/money'
import { objectState, useObjectSummaries, objectLabel } from '../objects/api'
import { useDictionary } from '../settings/api'
import { Lock, PenLine } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  type Expense,
  expenseCategoryLabel,
  useCreateExpenseCategory,
  useExpenseTitles,
  useOneTimeNames,
  useSaveExpense,
} from './api'

/** Значення поля «Об'єкт» для загальної витрати (можна передати як objectId). */
export const GENERAL_EXPENSE = 'general'
const GENERAL = GENERAL_EXPENSE
/** Значення поля категорії для разової назви (у базі — category_id = null). */
const ONE_TIME = 'one-time'

const schema = z.object({
  category_id: z.string().min(1, 'Виберіть категорію'),
  category_name: z.string().trim().max(60, 'Не більше 60 символів'),
  amount: z
    .string()
    .trim()
    .refine((v) => {
      const k = parseMoney(v)
      return k !== null && k > 0
    }, 'Вкажіть суму більшу за 0, напр. 1500 або 1 500,50'),
  object_id: z.string().min(1, "Виберіть об'єкт або «Без об'єкта»"),
  title: z.string().trim().max(200, 'Не більше 200 символів'),
  date: z.string().min(1, 'Вкажіть дату'),
  comment: z.string().trim().max(500, 'Не більше 500 символів'),
})
type Values = z.infer<typeof schema>

/**
 * Витрата: категорія → сума → зберегти. Об'єкт — з картки об'єкта підставляється сам;
 * «Без об'єкта» — загальна витрата бізнесу. Зміна — та сама форма; історію пише база.
 */
export function ExpenseFormSheet({
  open,
  onOpenChange,
  objectId,
  expense,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Об'єкт за замовчуванням (з картки об'єкта); без нього — порожній вибір. */
  objectId?: string
  expense?: Expense | null
}) {
  const save = useSaveExpense()
  const createCategory = useCreateExpenseCategory()
  const categories = useDictionary('expense_categories')
  const objects = useObjectSummaries()
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      category_id: '',
      category_name: '',
      amount: '',
      object_id: objectId ?? '',
      title: '',
      date: todayKyiv(),
      comment: '',
    },
  })
  const { reset, control, setValue } = form

  // Під час відкриття — закрити «+ Своя категорія» (стан змінюється в рендері, не в ефекті)
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const openKey = open ? (expense?.id ?? 'new') : null
  if (openKey !== openedFor) {
    setOpenedFor(openKey)
    setAdding(false)
    setNewName('')
  }

  useEffect(() => {
    if (!open) return
    reset(
      expense
        ? {
            category_id: expense.category_id ?? ONE_TIME,
            category_name: expense.category_name,
            amount: kopecksToInput(toKopecks(expense.amount)),
            object_id: expense.object_id ?? GENERAL,
            title: expense.title,
            date: expense.date,
            comment: expense.comment,
          }
        : {
            category_id: '',
            category_name: '',
            amount: '',
            object_id: objectId ?? '',
            title: '',
            date: todayKyiv(),
            comment: '',
          },
    )
  }, [open, expense, objectId, reset])

  const [categoryValue, amountValue, objectValue] = useWatch({
    control,
    name: ['category_id', 'amount', 'object_id'],
  })

  // Категорії: видимі + поточна (якщо її сховали після запису)
  const allCategories = useMemo(() => categories.data ?? [], [categories.data])
  const categoryOptions = allCategories
    .filter((c) => !c.is_hidden || c.id === expense?.category_id)
    .map((c) => ({ value: c.id, label: c.name }))
  const category = allCategories.find((c) => c.id === categoryValue)
  const oneTime = categoryValue === ONE_TIME
  const oneTimeNames = useOneTimeNames(open && oneTime)
  // «Що купили»: обов'язково, якщо так позначено в категорії; інакше — необов'язково, коли в
  // категорії вже записували назви (підказки) або назва вже є в цій витраті
  const titles = useExpenseTitles(open && category ? category.id : undefined)
  const titleRequired = Boolean(category?.requires_title)
  const showTitle = titleRequired || Boolean(expense?.title) || (titles.data?.length ?? 0) > 0

  // Об'єкти: активні (на завершені й архівні нових витрат немає); при зміні — і поточний
  const choices = useMemo(
    () =>
      (objects.data ?? []).filter(
        (o) => objectState(o) === 'active' || o.id === expense?.object_id || o.id === objectId,
      ),
    [objects.data, expense?.object_id, objectId],
  )
  const summary =
    objectValue && objectValue !== GENERAL ? choices.find((o) => o.id === objectValue) : undefined

  // «Що зміниться» в прибутку об'єкта
  const amountK = parseMoney(amountValue ?? '') ?? 0
  const sameObject = expense && expense.object_id === summary?.id
  // разом для клієнта (з націнкою на матеріали); витрата націнку не змінює
  const priceK = summary?.total_price === null || !summary ? null : toKopecks(summary.total_price)
  const costBefore = toKopecks(summary?.cost_total ?? 0)
  const expensesBefore = toKopecks(summary?.expenses_total ?? 0)
  const replaced = sameObject && !expense.cancelled_at ? toKopecks(expense.amount) : 0
  const expensesAfter = expensesBefore - replaced + amountK
  const materials = costBefore - expensesBefore
  const profitBefore = priceK === null ? null : priceK - costBefore
  const profitAfter = priceK === null ? null : priceK - materials - expensesAfter

  // Витрата завершеного об'єкта: змінюється лише сума; різниця — виправлення поточного місяця
  const completedObject = expense?.object_id
    ? (objects.data ?? []).find((o) => o.id === expense.object_id && o.completed_at)
    : undefined
  const locked = Boolean(completedObject && expense && !expense.cancelled_at)
  const correction = locked && expense ? toKopecks(expense.amount) - amountK : 0

  const addCategory = () => {
    const name = newName.trim()
    if (!name) return
    const sort = Math.max(0, ...allCategories.map((c) => c.sort)) + 1
    createCategory.mutate(
      { name, sort },
      {
        onSuccess: (id) => {
          setValue('category_id', id, { shouldValidate: true })
          setAdding(false)
          setNewName('')
          toast.success('Категорію додано')
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    )
  }

  const submit = (addAnother: boolean) =>
    form.handleSubmit((v) => {
      if (locked && expense) {
        return save
          .mutateAsync({
            id: expense.id,
            values: {
              category_id: expense.category_id,
              category_name: expense.category_name,
              amount: toHryvnias(parseMoney(v.amount) ?? 0),
              object_id: expense.object_id,
              title: expense.title,
              date: expense.date,
              comment: expense.comment,
            },
            amountOnly: true,
          })
          .then(
            () => {
              toast.success('Суму змінено — різницю враховано у виправленнях')
              onOpenChange(false)
            },
            (error: unknown) => form.setError('root', { message: errorMessage(error) }),
          )
      }
      const isOneTime = v.category_id === ONE_TIME
      if (isOneTime && !v.category_name.trim()) {
        form.setError('category_name', { message: 'Вкажіть назву разової категорії' })
        return
      }
      const cat = allCategories.find((c) => c.id === v.category_id)
      if (cat?.requires_title && !v.title.trim()) {
        form.setError('title', { message: 'Вкажіть, що саме купили' })
        return
      }
      return save
        .mutateAsync({
          id: expense?.id,
          values: {
            category_id: isOneTime ? null : v.category_id,
            category_name: isOneTime ? v.category_name.trim() : '',
            amount: toHryvnias(parseMoney(v.amount) ?? 0),
            object_id: v.object_id === GENERAL ? null : v.object_id,
            title: v.title.trim(),
            date: v.date,
            comment: v.comment,
          },
        })
        .then(
          () => {
            toast.success(expense ? 'Витрату змінено' : 'Витрату записано')
            if (addAnother) {
              reset({ ...v, amount: '', title: '', comment: '' })
            } else onOpenChange(false)
          },
          (error: unknown) => form.setError('root', { message: errorMessage(error) }),
        )
    })()

  const { errors, isSubmitting } = form.formState
  return (
    <FormSheet
      error={errors.root?.message}
      open={open}
      onOpenChange={onOpenChange}
      title={locked ? 'Змінити суму витрати' : expense ? 'Змінити витрату' : 'Нова витрата'}
      footer={
        expense ? (
          <>
            <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
              Скасувати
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
              Зберегти витрату
            </Button>
          </>
        )
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        {locked && expense && (
          <>
            <p className="flex gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
              <Lock className="size-4 shrink-0" />
              <span>
                Об'єкт завершено: можна змінити лише суму. Різниця піде у «Виправлення завершених
                об'єктів» поточного місяця; фінальний прибуток не зміниться.
              </span>
            </p>
            <dl className="grid gap-1 rounded-xl border p-3.5 text-sm">
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-muted-foreground">Категорія</dt>
                <dd className="break-words">
                  {expenseCategoryLabel(expense, new Map(allCategories.map((c) => [c.id, c])))}
                  {expense.title ? ` · ${expense.title}` : ''}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-muted-foreground">Об'єкт</dt>
                <dd className="break-words">{completedObject?.address}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-muted-foreground">Дата</dt>
                <dd>{formatDate(expense.date)}</dd>
              </div>
              {expense.comment && (
                <div className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-muted-foreground">Коментар</dt>
                  <dd className="break-words">{expense.comment}</dd>
                </div>
              )}
            </dl>
          </>
        )}
        {!locked && (
          <>
            <div className="grid gap-1.5">
              <ChipGroup
                label="Категорія"
                options={categoryOptions}
                value={categoryValue || null}
                onChange={(id) => setValue('category_id', id, { shouldValidate: true })}
                onAdd={adding ? undefined : () => setAdding(true)}
                addLabel="Нова постійна"
                extra={
                  <button
                    type="button"
                    aria-pressed={oneTime}
                    onClick={() => {
                      setAdding(false)
                      setValue('category_id', ONE_TIME, { shouldValidate: true })
                    }}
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
              {adding && (
                <div className="flex gap-2">
                  <Input
                    aria-label="Назва нової категорії"
                    placeholder="Назва категорії"
                    maxLength={60}
                    autoFocus
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addCategory()
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={!newName.trim() || createCategory.isPending}
                    onClick={addCategory}
                  >
                    Додати
                  </Button>
                </div>
              )}
              {oneTime && (
                <FormField
                  label="Разова категорія"
                  htmlFor="expense-category-name"
                  error={errors.category_name?.message}
                  hint="Лише для цієї витрати — у налаштуваннях не з'явиться."
                >
                  <Input
                    id="expense-category-name"
                    list="expense-category-name-suggestions"
                    autoComplete="off"
                    maxLength={60}
                    placeholder="напр. Обід бригади"
                    {...form.register('category_name')}
                    aria-invalid={Boolean(errors.category_name)}
                  />
                  <datalist id="expense-category-name-suggestions">
                    {(oneTimeNames.data ?? []).map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </FormField>
              )}
              {errors.category_id?.message && (
                <p role="alert" className="text-sm text-destructive">
                  {errors.category_id.message}
                </p>
              )}
            </div>

            {showTitle && (
              <FormField
                label={titleRequired ? 'Що саме купили' : "Що саме купили (необов'язково)"}
                htmlFor="expense-title"
                error={errors.title?.message}
              >
                <Input
                  id="expense-title"
                  list="expense-title-suggestions"
                  autoComplete="off"
                  placeholder="напр. дюбелі 10×160"
                  {...form.register('title')}
                  aria-invalid={Boolean(errors.title)}
                />
                <datalist id="expense-title-suggestions">
                  {(titles.data ?? []).map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </FormField>
            )}
          </>
        )}

        <div className="grid gap-1.5">
          <AmountInput
            id="expense-amount"
            label="Сума"
            invalid={Boolean(errors.amount)}
            {...form.register('amount')}
          />
          {errors.amount?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.amount.message}
            </p>
          )}
        </div>

        {locked && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/70 p-3.5 text-[13px]">
            <span>Виправлення поточного місяця</span>
            <Money value={correction} size="sm" sign="always" tone="auto" />
          </div>
        )}

        {!locked && (
          <>
            <FormField label="Об'єкт" htmlFor="expense-object" error={errors.object_id?.message}>
              <NativeSelect
                id="expense-object"
                {...form.register('object_id')}
                aria-invalid={Boolean(errors.object_id)}
              >
                <option value="" disabled>
                  Виберіть об'єкт
                </option>
                <option value={GENERAL}>Без об'єкта — загальна витрата</option>
                {choices.map((o) => (
                  <option key={o.id} value={o.id ?? ''}>
                    {objectLabel(o)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Дата" htmlFor="expense-date" error={errors.date?.message}>
                <Input
                  id="expense-date"
                  type="date"
                  min="2020-01-01"
                  max={todayKyiv()}
                  {...form.register('date')}
                />
              </FormField>
              <FormField label="Коментар" htmlFor="expense-comment" error={errors.comment?.message}>
                <Input
                  id="expense-comment"
                  placeholder="необов'язково"
                  {...form.register('comment')}
                />
              </FormField>
            </div>

            {summary && profitBefore !== null && profitAfter !== null && (
              <ImpactNote
                title="Прибуток об'єкта після збереження"
                before={
                  <Money value={profitBefore} size="sm" tone="auto" className="font-normal" />
                }
                after={<Money value={profitAfter} size="sm" tone="auto" />}
              >
                <LayerBar price={priceK} materials={materials} expenses={expensesAfter} size="sm" />
              </ImpactNote>
            )}
            {summary && priceK === null && (
              <p className="text-[13px] text-muted-foreground">
                Загальна сума для клієнта ще не вказана — прибуток порахується, коли її додати.
              </p>
            )}
            {objectValue === GENERAL && (
              <p className="text-[13px] text-muted-foreground">
                Загальна витрата не змінює прибуток об'єктів — вона зменшує прибуток бізнесу за
                місяць.
              </p>
            )}
          </>
        )}
      </form>
    </FormSheet>
  )
}
