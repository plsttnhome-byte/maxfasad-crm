import { Menu, Plus } from 'lucide-react'
import { useState } from 'react'
import { NavLink, Outlet, ScrollRestoration } from 'react-router'
import { Brand } from '@/components/shared/blocks'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { ExpenseFormSheet } from '@/features/expenses/expense-form'
import { PaymentFormSheet } from '@/features/payments/payment-form'
import { SaleFormSheet } from '@/features/sales/sale-form'
import { PurchaseFormSheet } from '@/features/stock/purchase-form'
import { UsageFormSheet } from '@/features/stock/usage-form'
import {
  CURRENT_STAGE,
  type LayoutContext,
  BOTTOM_NAV_LEFT,
  BOTTOM_NAV_RIGHT,
  MENU_NAV,
  type NavItem,
  type QuickContext,
  QUICK_ACTIONS,
  SIDEBAR_NAV,
} from './nav'
import { useSignOut } from './use-sign-out'

/** Каркас «Шари»: біле бічне меню (ПК) або верхня + нижня панель (телефон). */
export function AppLayout() {
  const [quickOpen, setQuickOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [action, setAction] = useState<string | null>(null)
  const [actionContext, setActionContext] = useState<QuickContext>({})
  const openQuickAction = (key: string, ctx: QuickContext = {}) => {
    setQuickOpen(false)
    setActionContext(ctx)
    setAction(key)
  }
  const closeAction = (open: boolean) => {
    if (!open) setAction(null)
  }
  const context: LayoutContext = { openQuickAction }

  return (
    <div className="min-h-dvh bg-background md:pl-60">
      <Sidebar onQuickAdd={() => setQuickOpen(true)} />

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-card/95 pr-2 pl-4 backdrop-blur md:hidden">
        <Brand />
        <Button variant="ghost" size="icon" aria-label="Меню" onClick={() => setMenuOpen(true)}>
          <Menu className="size-[22px]" />
        </Button>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pt-5 pb-32 md:px-9 md:pt-8 md:pb-12">
        <Outlet context={context} />
        {/* «Назад» повертає на ту саму позицію; новий перехід — угорі сторінки */}
        <ScrollRestoration />
      </main>

      <BottomNav onQuickAdd={() => setQuickOpen(true)} />
      <MobileMenu open={menuOpen} onOpenChange={setMenuOpen} />
      <QuickAddSheet open={quickOpen} onOpenChange={setQuickOpen} onSelect={openQuickAction} />
      <PaymentFormSheet open={action === 'payment'} onOpenChange={(o) => !o && setAction(null)} />
      <ExpenseFormSheet open={action === 'expense'} onOpenChange={closeAction} />
      <PurchaseFormSheet
        open={action === 'purchase'}
        onOpenChange={closeAction}
        itemId={actionContext.itemId}
        onRecordUsage={(itemId) => openQuickAction('usage', { itemId })}
      />
      <SaleFormSheet
        open={action === 'sale'}
        onOpenChange={closeAction}
        itemId={actionContext.itemId}
      />
      <UsageFormSheet
        open={action === 'usage'}
        onOpenChange={closeAction}
        itemId={actionContext.itemId}
        objectId={actionContext.objectId}
      />
    </div>
  )
}

function Sidebar({ onQuickAdd }: { onQuickAdd: () => void }) {
  const signOut = useSignOut()
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col gap-1 border-r bg-card px-3.5 py-5 md:flex">
      <Brand className="px-2 pb-4" />
      <Button variant="accent" className="mb-3 w-full" onClick={onQuickAdd}>
        <Plus /> Додати
      </Button>
      <nav className="flex flex-1 flex-col gap-1" aria-label="Розділи">
        {SIDEBAR_NAV.map((item) => (
          <SideLink key={item.to} item={item} />
        ))}
      </nav>
      <Button variant="ghost" className="justify-start text-muted-foreground" onClick={signOut}>
        Вийти
      </Button>
    </aside>
  )
}

function SideLink({ item }: { item: NavItem }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      className={({ isActive }) =>
        cn(
          'flex h-11 items-center gap-3 rounded-lg px-3 text-[15px] transition-colors hover:bg-muted',
          isActive ? 'bg-muted font-bold text-foreground' : 'font-medium text-muted-foreground',
        )
      }
    >
      <Icon className="size-5" />
      {item.label}
    </NavLink>
  )
}

function BottomNav({ onQuickAdd }: { onQuickAdd: () => void }) {
  return (
    <nav
      aria-label="Основна навігація"
      className="pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-card md:hidden"
    >
      {BOTTOM_NAV_LEFT.map((item) => (
        <BottomLink key={item.to} item={item} />
      ))}
      <div className="flex items-center justify-center">
        <button
          type="button"
          aria-label="Додати"
          onClick={onQuickAdd}
          className="-mt-2 grid size-[54px] place-items-center rounded-2xl bg-ochre text-foreground shadow-[0_6px_16px_rgba(160,110,0,0.35)] transition-transform active:scale-95"
        >
          <Plus className="size-7" strokeWidth={2.4} />
        </button>
      </div>
      {BOTTOM_NAV_RIGHT.map((item) => (
        <BottomLink key={item.to} item={item} />
      ))}
    </nav>
  )
}

function BottomLink({ item }: { item: NavItem }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      className={({ isActive }) =>
        cn(
          'flex h-[68px] flex-col items-center justify-center gap-1 text-[11px]',
          isActive ? 'font-bold text-foreground' : 'font-medium text-muted-foreground',
        )
      }
    >
      <Icon className="size-[22px]" />
      {item.label}
    </NavLink>
  )
}

function MobileMenu({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const signOut = useSignOut()
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-3 bg-card p-4">
        <SheetHeader className="p-0 pt-1">
          <SheetTitle className="font-display text-lg font-semibold">Меню</SheetTitle>
          <SheetDescription className="sr-only">Інші розділи</SheetDescription>
        </SheetHeader>
        <nav className="flex flex-col gap-1" onClick={() => onOpenChange(false)}>
          {MENU_NAV.map((item) => (
            <SideLink key={item.to} item={item} />
          ))}
        </nav>
        <Button variant="outline" size="lg" className="mt-auto" onClick={signOut}>
          Вийти
        </Button>
      </SheetContent>
    </Sheet>
  )
}

function QuickAddSheet({
  open,
  onOpenChange,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (key: string) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="gap-3 rounded-t-2xl bg-card p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:w-[440px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border md:data-[side=bottom]:inset-x-auto md:data-[side=bottom]:top-1/2 md:data-[side=bottom]:bottom-auto md:data-[side=bottom]:left-1/2"
      >
        <SheetHeader className="p-0">
          <SheetTitle className="font-display text-lg font-semibold">Додати</SheetTitle>
          <SheetDescription>Що записати?</SheetDescription>
        </SheetHeader>
        <ul className="grid grid-cols-2 gap-2">
          {QUICK_ACTIONS.map(({ key, label, icon: Icon, stage }) => (
            <li key={key}>
              <button
                type="button"
                disabled={stage > CURRENT_STAGE}
                onClick={() => onSelect(key)}
                className="flex h-full min-h-[84px] w-full flex-col items-start justify-between gap-2 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="grid size-9 place-items-center rounded-lg bg-ochre-soft text-ochre-ink">
                  <Icon className="size-5" />
                </span>
                <span className="grid">
                  <span className="text-sm leading-tight font-semibold">{label}</span>
                  {stage > CURRENT_STAGE && (
                    <span className="text-xs text-muted-foreground">етап {stage}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )
}
