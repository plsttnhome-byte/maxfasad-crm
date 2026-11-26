import type { ReactNode } from 'react'
import { useIsDesktop } from '@/lib/use-media-query'
import { cn } from '@/lib/utils'

export type Column<T> = {
  key: string
  header: string
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
  className?: string
}

/**
 * Таблиця на комп'ютері, рядки-картки на телефоні (DESIGN.md).
 * `card` — як рядок виглядає на телефоні (зазвичай `ListRow`).
 */
export function ResponsiveTable<T>({
  rows,
  columns,
  rowKey,
  card,
  onRowClick,
  label,
}: {
  rows: readonly T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  card: (row: T) => ReactNode
  onRowClick?: (row: T) => void
  label: string
}) {
  const desktop = useIsDesktop()

  if (!desktop) {
    return (
      <div className="min-w-0 divide-y overflow-hidden rounded-xl border bg-card">
        {rows.map((row) => (
          <div key={rowKey(row)}>{card(row)}</div>
        ))}
      </div>
    )
  }

  return (
    <div className="min-w-0 overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm" aria-label={label}>
        <thead>
          <tr className="border-b text-[13px] text-muted-foreground">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  'px-4 py-2.5 font-semibold',
                  c.align === 'right' ? 'text-right' : 'text-left',
                  c.className,
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onRowClick(row)
                      }
                    }
                  : undefined
              }
              tabIndex={onRowClick ? 0 : undefined}
              className={cn(
                onRowClick &&
                  'cursor-pointer transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60',
              )}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cn(
                    'px-4 py-3 align-middle',
                    c.align === 'right' ? 'num text-right' : 'text-left',
                    c.className,
                  )}
                >
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
