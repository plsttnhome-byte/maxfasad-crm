import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, Pencil } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/page'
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
import { type DictRow, useDictionary, useDictionaryMutations } from './api'
import { type DictConfig, nameSchema } from './dictionaries'
import { moveItem, nextSort } from './order'

export function DictionaryPage({ config }: { config: DictConfig }) {
  const query = useDictionary(config.table)
  const { create, update, reorder } = useDictionaryMutations(config.table)
  const [newName, setNewName] = useState('')
  const [newError, setNewError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<DictRow | null>(null)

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
    <div>
      <PageHeader title={config.title} back={{ to: '/settings', label: 'Налаштування' }} />
      <p className="mb-4 text-sm text-muted-foreground">{config.description}</p>

      <form onSubmit={onAdd} className="mb-4 flex gap-2" noValidate>
        <div className="flex-1">
          <Input
            aria-label={config.placeholder}
            placeholder={config.placeholder}
            value={newName}
            maxLength={config.maxLength + 10}
            onChange={(e) => setNewName(e.target.value)}
            aria-invalid={Boolean(newError)}
            className="h-11"
          />
          {newError && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {newError}
            </p>
          )}
        </div>
        <Button type="submit" className="h-11" disabled={create.isPending}>
          Додати
        </Button>
      </form>

      {query.isPending && <p className="text-sm text-muted-foreground">Завантаження…</p>}
      {query.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(query.error)}
        </p>
      )}

      <ul className="divide-y rounded-xl border bg-background">
        {visible.map((row, index) => (
          <li key={row.id} className="flex items-center gap-1 py-1.5 pr-1.5 pl-3">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setRenaming(row)}
                className="flex max-w-full items-center gap-1.5 py-1.5 text-left text-sm font-medium"
              >
                <span className="truncate">{row.name}</span>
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
                <label className="flex items-center gap-2 pb-1 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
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
              size="icon-lg"
              aria-label={`Вище: ${row.name}`}
              disabled={busy || index === 0}
              onClick={() => move(row, 'up')}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label={`Нижче: ${row.name}`}
              disabled={busy || index === visible.length - 1}
              onClick={() => move(row, 'down')}
            >
              <ArrowDown />
            </Button>
            {row.is_completed ? (
              <span className="size-9" aria-hidden />
            ) : (
              <Button
                variant="ghost"
                size="icon-lg"
                aria-label={`Сховати: ${row.name}`}
                disabled={busy}
                onClick={() => setHidden(row, true)}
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
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Сховані</h2>
          <ul className="divide-y rounded-xl border bg-background">
            {hidden.map((row) => (
              <li key={row.id} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
                <span className="flex-1 truncate text-sm text-muted-foreground">{row.name}</span>
                <Button
                  variant="outline"
                  className="h-9"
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
          className="h-11"
        />
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="submit" className="h-11" disabled={pending}>
          Зберегти
        </Button>
      </DialogFooter>
    </form>
  )
}
