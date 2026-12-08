import { type ReactNode, useCallback, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import type { Json } from '@/lib/database.types'
import { ChangeDeclined } from '@/lib/errors'
import { formatCount, formatDate } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { db } from '@/lib/supabase'
import {
  type ConfirmStockChange,
  StockEffectsContext,
  type StockChange,
} from './stock-effects-context'

const RECORDS = { one: 'запису', few: 'записів', many: 'записів' }

export function StockEffectsProvider({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState<StockChange[] | null>(null)
  const answer = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback<ConfirmStockChange>(async (action, args) => {
    const { data, error } = await db().rpc('preview_stock_change', {
      p_fn: action,
      p_args: args as Json,
    })
    // перегляд не вдався (напр. дію відхилить сама база) — справжнє збереження покаже причину
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return
    const list = (data as { changes?: StockChange[] }).changes ?? []
    if (list.length === 0) return
    const ok = await new Promise<boolean>((resolve) => {
      answer.current = resolve
      setChanges(list)
    })
    if (!ok) throw new ChangeDeclined()
  }, [])

  const close = (ok: boolean) => {
    answer.current?.(ok)
    answer.current = null
    setChanges(null)
  }

  return (
    <StockEffectsContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={changes !== null}
        onOpenChange={(open) => !open && close(false)}
        title="Зміниться собівартість інших записів"
        consequence={
          changes
            ? `склад перераховано за датами операцій — собівартість ${formatCount(changes.length, RECORDS)} стане іншою.`
            : ''
        }
        confirmLabel="Зберегти"
        cancelLabel="Не зберігати"
        onConfirm={() => close(true)}
      >
        {changes && <StockChangeList changes={changes} />}
      </ConfirmDialog>
    </StockEffectsContext.Provider>
  )
}

function label(c: StockChange): string {
  if (c.kind === 'sale') return `Продаж · ${c.target}`
  if (c.kind === 'adjustment') return c.target
  return c.target
}

function StockChangeList({ changes }: { changes: StockChange[] }) {
  const completed = changes.some((c) => c.completed)
  const sales = changes.some((c) => c.kind === 'sale')
  return (
    <div className="grid gap-2">
      <ul aria-label="Що зміниться" className="grid max-h-72 gap-1.5 overflow-y-auto">
        {changes.map((c) => (
          <li key={c.id} className="grid min-w-0 gap-0.5 rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <span className="min-w-0 font-semibold break-words">
              {label(c)}
              {c.completed && (
                <span className="font-normal text-muted-foreground"> · завершено</span>
              )}
            </span>
            <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-[13px] text-muted-foreground">
              <span className="min-w-0 break-words">
                {c.item}, {formatDate(c.date)}
              </span>
              <span className="num whitespace-nowrap text-foreground">
                <Money value={toKopecks(c.old ?? 0)} size="sm" className="font-normal" />
                <span className="px-1.5 text-muted-foreground">→</span>
                <Money value={toKopecks(c.new ?? 0)} size="sm" />
              </span>
            </span>
          </li>
        ))}
      </ul>
      {completed && (
        <p className="text-xs text-muted-foreground">
          Завершений об'єкт не відкривається: різниця піде у «Виправлення після завершення» цього
          місяця.
        </p>
      )}
      {sales && (
        <p className="text-xs text-muted-foreground">
          Прибуток продажу зміниться в місяці продажу. Гроші не рухаються.
        </p>
      )}
    </div>
  )
}
