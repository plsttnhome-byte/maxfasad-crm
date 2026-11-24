import { Menu, Plus } from 'lucide-react'
import { useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import {
  BOTTOM_NAV_LEFT,
  BOTTOM_NAV_RIGHT,
  BRAND_ICON as Brand,
  MENU_NAV,
  type NavItem,
  QUICK_ACTIONS,
  SIDEBAR_NAV,
} from './nav'
import { useSignOut } from './use-sign-out'

/** Каркас для авторизованого користувача: бічне меню (ПК) або нижня панель (телефон). */
export function AppLayout() {
  const [quickOpen, setQuickOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="min-h-dvh bg-muted/30 md:pl-60">
      <Sidebar onQuickAdd={() => setQuickOpen(true)} />

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur md:hidden">
        <span className="flex items-center gap-2 font-semibold">
          <Brand className="size-5 text-primary" />
          MaxFasad
        </span>
        <Button variant="ghost" size="icon-lg" aria-label="Меню" onClick={() => setMenuOpen(true)}>
          <Menu />
        </Button>
      </header>

      <main className="mx-auto w-full max-w-3xl px-4 pt-4 pb-28 md:px-8 md:pt-8 md:pb-10">
        <Outlet />
      </main>

      <BottomNav onQuickAdd={() => setQuickOpen(true)} />
      <MobileMenu open={menuOpen} onOpenChange={setMenuOpen} />
      <QuickAddSheet open={quickOpen} onOpenChange={setQuickOpen} />
    </div>
  )
}

function Sidebar({ onQuickAdd }: { onQuickAdd: () => void }) {
  const signOut = useSignOut()
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r bg-background p-3 md:flex">
      <div className="flex items-center gap-2 px-2 py-3 text-lg font-semibold">
        <Brand className="size-6 text-primary" />
        MaxFasad CRM
      </div>
      <Button className="mb-3 h-10 w-full" onClick={onQuickAdd}>
        <Plus /> Додати
      </Button>
      <nav className="flex flex-1 flex-col gap-1">
        {SIDEBAR_NAV.map((item) => (
          <SideLink key={item.to} item={item} />
        ))}
      </nav>
      <Button variant="ghost" className="h-10 justify-start" onClick={signOut}>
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
          'flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors hover:bg-muted',
          isActive ? 'bg-muted text-foreground' : 'text-muted-foreground',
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
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {BOTTOM_NAV_LEFT.map((item) => (
        <BottomLink key={item.to} item={item} />
      ))}
      <div className="flex items-center justify-center">
        <button
          type="button"
          aria-label="Додати"
          onClick={onQuickAdd}
          className="-mt-5 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg active:scale-95"
        >
          <Plus className="size-7" />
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
          'flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium',
          isActive ? 'text-primary' : 'text-muted-foreground',
        )
      }
    >
      <Icon className="size-5" />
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
      <SheetContent side="right" className="p-4">
        <SheetHeader className="p-0">
          <SheetTitle>Меню</SheetTitle>
          <SheetDescription className="sr-only">Інші розділи</SheetDescription>
        </SheetHeader>
        <nav className="flex flex-col gap-1" onClick={() => onOpenChange(false)}>
          {MENU_NAV.map((item) => (
            <SideLink key={item.to} item={item} />
          ))}
        </nav>
        <Button variant="outline" className="mt-auto h-11" onClick={signOut}>
          Вийти
        </Button>
      </SheetContent>
    </Sheet>
  )
}

function QuickAddSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="rounded-t-2xl p-4 md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:w-96 md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:border"
      >
        <SheetHeader className="p-0">
          <SheetTitle>Додати</SheetTitle>
          <SheetDescription>
            Швидкі дії з'являться разом із відповідними розділами.
          </SheetDescription>
        </SheetHeader>
        <ul className="grid gap-2 pb-[env(safe-area-inset-bottom)]">
          {QUICK_ACTIONS.map(({ key, label, icon: Icon, stage }) => (
            <li key={key}>
              <button
                type="button"
                disabled
                className="flex h-12 w-full items-center gap-3 rounded-xl border px-3 text-left text-sm disabled:opacity-60"
              >
                <Icon className="size-5 text-primary" />
                <span className="flex-1 font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">етап {stage}</span>
              </button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )
}
