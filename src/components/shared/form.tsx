import { Plus } from 'lucide-react'
import { forwardRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { useIsDesktop } from '@/lib/use-media-query'

/**
 * Форма додавання / зміни: шторка знизу на телефоні, бічна панель праворуч на комп'ютері.
 * Кнопки внизу закріплені й завжди видні. `error` — чому не збереглося: показується одразу над
 * кнопками (його видно без прокрутки, як у формі списання), лише в цьому одному місці.
 */
export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  error,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer: ReactNode
  error?: string | null
}) {
  const desktop = useIsDesktop()
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={desktop ? 'right' : 'bottom'}
        className={cn(
          'gap-0 bg-card p-0',
          desktop
            ? 'data-[side=right]:w-[440px] data-[side=right]:sm:max-w-[440px]'
            : 'max-h-[92dvh] rounded-t-2xl',
        )}
        // Телефон: не ставити курсор у перше поле — iPhone одразу відкривав би барабан списку чи
        // клавіатуру. Фокус — на саму панель; поле людина вибирає сама. Комп'ютер — як було.
        onOpenAutoFocus={
          desktop
            ? undefined
            : (e) => {
                e.preventDefault()
                ;(e.currentTarget as HTMLElement | null)?.focus()
              }
        }
      >
        {!desktop && <span aria-hidden className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-input" />}
        <SheetHeader className="px-5 pt-4 pb-2">
          <SheetTitle className="font-display text-lg font-semibold">{title}</SheetTitle>
          <SheetDescription className={cn(!description && 'sr-only')}>
            {description ?? title}
          </SheetDescription>
        </SheetHeader>
        <div className="grid flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto px-5 py-2">
          {children}
        </div>
        <div className="grid grid-cols-2 gap-2 border-t bg-card px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          {error && (
            <p
              role="alert"
              className="col-span-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm break-words text-destructive"
            >
              {error}
            </p>
          )}
          {footer}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Вибір одного варіанта чипами (категорії, фільтри). Останній чип — «+ Своя», якщо треба. */
export function ChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  onAdd,
  addLabel = 'Своя',
  extra,
}: {
  label: string
  options: { value: T; label: string }[]
  value: T | null
  onChange: (value: T) => void
  onAdd?: () => void
  addLabel?: string
  /** Додаткові кнопки в кінці ряду (напр. «Разова назва»). */
  extra?: ReactNode
}) {
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-2 text-[13px] font-semibold text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={cn(
              'min-h-11 rounded-lg border px-3.5 text-sm font-medium transition-colors',
              o.value === value
                ? 'border-foreground bg-foreground text-primary-foreground'
                : 'bg-card hover:bg-muted',
            )}
          >
            {o.label}
          </button>
        ))}
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-dashed border-input px-3.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <Plus className="size-4" /> {addLabel}
          </button>
        )}
        {extra}
      </div>
    </fieldset>
  )
}

/**
 * Велике поле суми. Системна цифрова клавіатура телефона (`inputMode="decimal"`);
 * значення — рядок, розбирається через `parseMoney()` у формі.
 */
export const AmountInput = forwardRef<
  HTMLInputElement,
  React.ComponentProps<'input'> & { label: string; invalid?: boolean }
>(function AmountInput({ label, invalid, className, id, ...props }, ref) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <label htmlFor={id} className="text-[13px] font-semibold text-muted-foreground">
        {label}
      </label>
      <span
        className={cn(
          'flex items-baseline gap-2 rounded-xl border-2 border-foreground bg-card px-4 py-2 focus-within:ring-3 focus-within:ring-ring/15',
          invalid && 'border-destructive',
        )}
      >
        <input
          ref={ref}
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-invalid={invalid}
          className={cn(
            'num w-0 min-w-0 flex-1 bg-transparent font-display text-[32px] font-semibold outline-none placeholder:text-input',
            className,
          )}
          {...props}
        />
        <span aria-hidden className="font-semibold text-muted-foreground">
          грн
        </span>
      </span>
    </div>
  )
})

/** «Що зміниться»: було → стане, з необов'язковою смугою. */
export function ImpactNote({
  title,
  before,
  after,
  children,
}: {
  title: string
  before: ReactNode
  after: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="grid gap-2 rounded-xl bg-muted/70 p-3.5 text-[13px]">
      <div className="flex items-center justify-between gap-3">
        <span>{title}</span>
        <span className="font-semibold">{after}</span>
      </div>
      {children}
      <span className="text-muted-foreground">було {before}</span>
    </div>
  )
}

/** Підтвердження з рядком «Що зміниться» (скасування, завершення, видалення фото). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  consequence,
  confirmLabel,
  cancelLabel = 'Ні',
  destructive,
  pending,
  onConfirm,
  children,
  consequenceLabel = 'Що зміниться:',
  confirmDisabled = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  consequence: ReactNode
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
  pending?: boolean
  onConfirm: () => void
  children?: ReactNode
  /** Підпис перед поясненням; для «чому не можна» — «Чому:». */
  consequenceLabel?: string
  /** Кнопка підтвердження недоступна (наприклад, у вікні неправильне значення). */
  confirmDisabled?: boolean
}) {
  const desktop = useIsDesktop()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto rounded-2xl p-5 sm:max-w-md"
        // Телефон: як у FormSheet — фокус на саме вікно, а не в перше поле (у вікні завершення —
        // відсоток націнки), щоб iPhone не відкривав клавіатуру сам. Комп'ютер — як було.
        onOpenAutoFocus={
          desktop
            ? undefined
            : (e) => {
                e.preventDefault()
                ;(e.currentTarget as HTMLElement | null)?.focus()
              }
        }
      >
        <DialogHeader>
          <DialogTitle className="font-display text-lg font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-sm text-foreground">
            <span className="font-semibold">{consequenceLabel} </span>
            {consequence}
          </DialogDescription>
        </DialogHeader>
        {children}
        {/* вузький екран — кнопки одна під одною, щоб довгі підписи («Скасувати закупівлю») не обрізались */}
        <DialogFooter className="-mx-5 -mb-5 grid grid-cols-1 gap-2 rounded-b-2xl px-5 sm:flex">
          <Button variant="outline" size="lg" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            size="lg"
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending || confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
