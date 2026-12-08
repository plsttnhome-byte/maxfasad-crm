import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, Pencil } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import { ConfirmDialog } from '@/components/shared/form'
import { formatCount } from '@/lib/format'
import {
  type DictRow,
  useCategoryUsage,
  useDeleteCategory,
  useDictionary,
  useDictionaryMutations,
} from './api'
import { type DictConfig, nameSchema } from './dictionaries'
import { moveItem, nextSort } from './order'

export function DictionaryPage({ config }: { config: DictConfig }) {
  const query = useDictionary(config.table)
  const { create, update, reorder } = useDictionaryMutations(config.table)
  const [newName, setNewName] = useState('')
  const [newError, setNewError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<DictRow | null>(null)
  const [hiding, setHiding] = useState<DictRow | null>(null)

  const items = query.data ?? []
  const visible = items.filter((i) => !i.is_hidden)
  const hidden = items.filter((i) => i.is_hidden)
  const busy = create.isPending || update.isPending || reorder.isPending

  const onAdd = (event: FormEvent) => {
    event.preventDefault()
    const parsed = nameSchema(config.maxLength).safeParse(newName)
    if (!parsed.success) {
      setNewError(parsed.error.issues[0]?.message ?? 'Перевірте назву')
      return
    }
    create.mutate(
      { name: parsed.data, sort: nextSort(items) },
      {
        onSuccess: () => {
          setNewName('')
          setNewError(null)
          toast.success('Додано')
        },
        onError: (error) => setNewError(errorMessage(error)),
      },
    )
  }

  const setHidden = (row: DictRow, isHidden: boolean) => {
    update.mutate(
      { id: row.id, patch: { is_hidden: isHidden } },
      {
        onSuccess: () => {
          if (isHidden) {
            toast(`«${row.name}» сховано`, {
              action: {
                label: 'Повернути',
                onClick: () => update.mutate({ id: row.id, patch: { is_hidden: false } }),
              },
            })
          } else {
            toast.success(`«${row.name}» повернуто`)
          }
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    )
  }

  const move = (row: DictRow, direction: 'up' | 'down') => {
    const changes = moveItem(visible, row.id, direction)
    if (changes.length === 0) return
    reorder.mutate(changes, { onError: (error) => toast.error(errorMessage(error)) })
  }

  return (
    <div className="md:max-w-2xl">
      <PageHeader
        title={config.title}
        back={{ to: '/settings', label: 'Налаштування' }}
        description={config.description}
      />

      <form onSubmit={onAdd} className="mb-4 flex gap-2" noValidate>
        <div className="flex-1">
          <Input
            aria-label={config.placeholder}
            placeholder={config.placeholder}
            value={newName}
            maxLength={config.maxLength + 10}
            onChange={(e) => setNewName(e.target.value)}
            aria-invalid={Boolean(newError)}
          />
          {newError && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {newError}
            </p>
          )}
        </div>
        <Button type="submit" size="lg" disabled={create.isPending}>
          Додати
        </Button>
      </form>

      {query.isPending && <ListSkeleton rows={5} />}
      {query.isError && (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      )}

      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {visible.map((row, index) => (
          <li key={row.id} className="flex min-h-14 items-center gap-0.5 py-1 pr-1 pl-4">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setRenaming(row)}
                className="flex min-h-9 max-w-full items-center gap-1.5 py-1 text-left text-[15px] leading-snug font-semibold"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{row.name}</span>
                {row.is_completed ? (
                  <Lock
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-label="системний"
                  />
                ) : (
                  <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                )}
              </button>
              {config.withRequiresTitle && (
                <label className="flex min-h-8 w-fit cursor-pointer items-center gap-2 pb-1 text-[13px] text-muted-foreground">
                  <input
                    type="checkbox"
                    className="size-[18px] accent-foreground"
                    checked={Boolean(row.requires_title)}
                    disabled={busy}
                    onChange={(e) =>
                      update.mutate(
                        { id: row.id, patch: { requires_title: e.target.checked } },
                        { onError: (error) => toast.error(errorMessage(error)) },
                      )
                    }
                  />
                  Питати, що саме купили
                </label>
              )}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Вище: ${row.name}`}
              disabled={busy || index === 0}
              onClick={() => move(row, 'up')}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Нижче: ${row.name}`}
              disabled={busy || index === visible.length - 1}
              onClick={() => move(row, 'down')}
            >
              <ArrowDown />
            </Button>
            {row.is_completed ? (
              <span className="size-11 shrink-0" aria-hidden />
            ) : (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Сховати: ${row.name}`}
                disabled={busy}
                onClick={() => (config.confirmHide ? setHiding(row) : setHidden(row, true))}
              >
                <EyeOff />
              </Button>
            )}
          </li>
        ))}
        {query.isSuccess && visible.length === 0 && (
          <li className="p-3 text-sm text-muted-foreground">Поки що порожньо.</li>
        )}
      </ul>

      {hidden.length > 0 && (
        <section className="mt-6">
          <h2 className="eyebrow mb-2">Сховані</h2>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {hidden.map((row) => (
              <li key={row.id} className="flex min-h-14 items-center gap-2 py-1.5 pr-2 pl-4">
                <span className="flex-1 truncate text-sm text-muted-foreground">{row.name}</span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setHidden(row, false)}
                >
                  <Eye /> Повернути
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <HideCategoryDialog
        row={hiding}
        pending={update.isPending}
        onClose={() => setHiding(null)}
        onConfirm={(row) => {
          setHidden(row, true)
          setHiding(null)
        }}
      />

      <RenameDialog
        row={renaming}
        maxLength={config.maxLength}
        pending={update.isPending}
        onClose={() => setRenaming(null)}
        onSave={(name, done) =>
          update.mutate(
            { id: renaming?.id ?? '', patch: { name } },
            {
              onSuccess: () => {
                toast.success('Назву змінено')
                setRenaming(null)
              },
              onError: (error) => done(errorMessage(error)),
            },
          )
        }
      />
    </div>
  )
}

function RenameDialog({
  row,
  maxLength,
  pending,
  onClose,
  onSave,
}: {
  row: DictRow | null
  maxLength: number
  pending: boolean
  onClose: () => void
  onSave: (name: string, fail: (message: string) => void) => void
}) {
  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {row && (
          <RenameForm
            key={row.id}
            row={row}
            maxLength={maxLength}
            pending={pending}
            onSave={onSave}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function RenameForm({
  row,
  maxLength,
  pending,
  onSave,
}: {
  row: DictRow
  maxLength: number
  pending: boolean
  onSave: (name: string, fail: (message: string) => void) => void
}) {
  const [name, setName] = useState(row.name)
  const [error, setError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const parsed = nameSchema(maxLength).safeParse(name)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Перевірте назву')
      return
    }
    onSave(parsed.data, setError)
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Перейменувати</DialogTitle>
        <DialogDescription>Нова назва з'явиться всюди, зокрема в старих записах.</DialogDescription>
      </DialogHeader>
      <div>
        <Input
          aria-label="Назва"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          aria-invalid={Boolean(error)}
        />
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="submit" size="lg" disabled={pending}>
          Зберегти
        </Button>
      </DialogFooter>
    </form>
  )
}

/**
 * Підтвердження для категорії витрат: де вона вже використовується. Використану можна лише сховати;
 * невикористану — сховати або видалити назавжди (остаточну перевірку робить база).
 */
function HideCategoryDialog({
  row,
  pending,
  onClose,
  onConfirm,
}: {
  row: DictRow | null
  pending: boolean
  onClose: () => void
  onConfirm: (row: DictRow) => void
}) {
  const usage = useCategoryUsage(row?.id ?? null)
  const remove = useDeleteCategory()
  const u = usage.data
  const used = u ? u.expenses + u.estimateLines > 0 : true
  const usedText = u
    ? [
        u.expenses > 0
          ? formatCount(u.expenses, { one: 'витрата', few: 'витрати', many: 'витрат' })
          : '',
        u.estimateLines > 0
          ? formatCount(u.estimateLines, {
              one: 'рядок кошторису',
              few: 'рядки кошторисів',
              many: 'рядків кошторисів',
            })
          : '',
      ]
        .filter(Boolean)
        .join(', ')
    : ''

  const doDelete = () => {
    if (!row) return
    remove.mutate(row.id, {
      onSuccess: () => {
        toast.success(`«${row.name}» видалено`)
        onClose()
      },
      onError: (error) => toast.error(errorMessage(error)),
    })
  }

  return (
    <ConfirmDialog
      open={Boolean(row)}
      onOpenChange={(open) => !open && onClose()}
      title={`Сховати «${row?.name ?? ''}»?`}
      consequence="категорія не пропонуватиметься в нових витратах і кошторисах. Старі записи збережуть її назву; повернути можна будь-коли в розділі «Сховані»."
      confirmLabel="Сховати"
      cancelLabel="Скасувати"
      pending={pending || usage.isPending || remove.isPending}
      onConfirm={() => row && onConfirm(row)}
    >
      {usage.isPending ? (
        <p className="text-sm text-muted-foreground">Перевіряю, де використовується…</p>
      ) : used ? (
        <p className="text-sm text-muted-foreground">
          Використовується: {usedText}. Видалити її не можна — лише сховати.
        </p>
      ) : (
        <div className="grid gap-2 rounded-lg bg-muted/70 p-3 text-sm">
          <p>Ще не використовувалась у жодній витраті чи кошторисі — її можна видалити назавжди.</p>
          <Button
            type="button"
            variant="destructive"
            className="w-fit"
            disabled={remove.isPending}
            onClick={doDelete}
          >
            Видалити назавжди
          </Button>
        </div>
      )}
    </ConfirmDialog>
  )
}
