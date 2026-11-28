import type { ReactNode } from 'react'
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
 * Універсальна панель деталей: бічна праворуч на комп'ютері, шторка знизу на телефоні.
 * Шапка — назва, пояснення й підсумок; тіло — довільний список (прокручується).
 */
export function DetailSheet({
  open,
  onOpenChange,
  title,
  description,
  total,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  /** Підсумок у шапці (дорівнює сумі рядків нижче). */
  total?: ReactNode
  children: ReactNode
}) {
  const desktop = useIsDesktop()
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={desktop ? 'right' : 'bottom'}
        className={cn(
          'gap-0 bg-card p-0',
          desktop
            ? 'data-[side=right]:w-[480px] data-[side=right]:sm:max-w-[480px]'
            : 'max-h-[92dvh] rounded-t-2xl',
        )}
      >
        {!desktop && <span aria-hidden className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-input" />}
        <SheetHeader className="gap-1 border-b px-5 pt-4 pr-12 pb-3">
          <SheetTitle className="font-display text-lg font-semibold">{title}</SheetTitle>
          <SheetDescription className={cn('text-[13px]', !description && 'sr-only')}>
            {description ?? title}
          </SheetDescription>
          {total}
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto pb-[max(12px,env(safe-area-inset-bottom))]">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  )
}
