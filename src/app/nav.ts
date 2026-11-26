import {
  Building2,
  HandCoins,
  House,
  type LucideIcon,
  Package,
  PackageMinus,
  Receipt,
  Settings,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
} from 'lucide-react'

export type NavItem = { to: string; label: string; icon: LucideIcon }

export const NAV = {
  home: { to: '/', label: 'Головна', icon: House },
  clients: { to: '/clients', label: 'Клієнти', icon: Users },
  objects: { to: '/objects', label: "Об'єкти", icon: Building2 },
  stock: { to: '/stock', label: 'Склад', icon: Package },
  finance: { to: '/finance', label: 'Фінанси', icon: Wallet },
  settings: { to: '/settings', label: 'Налаштування', icon: Settings },
} satisfies Record<string, NavItem>

/** Порядок розділів у бічному меню комп'ютера. */
export const SIDEBAR_NAV: NavItem[] = [
  NAV.home,
  NAV.clients,
  NAV.objects,
  NAV.stock,
  NAV.finance,
  NAV.settings,
]

/** Нижня панель телефона: дві кнопки, [+], дві кнопки. */
export const BOTTOM_NAV_LEFT: NavItem[] = [NAV.home, NAV.objects]
export const BOTTOM_NAV_RIGHT: NavItem[] = [NAV.stock, NAV.finance]

/** Розділи в меню ☰ на телефоні. */
export const MENU_NAV: NavItem[] = [NAV.clients, NAV.settings]

export type QuickAction = { key: string; label: string; icon: LucideIcon; stage: number }

/** Швидкі дії кнопки [+]; `stage` — етап плану, на якому дія запрацює. */
export const QUICK_ACTIONS: QuickAction[] = [
  { key: 'payment', label: 'Оплата', icon: HandCoins, stage: 2 },
  { key: 'expense', label: 'Витрата', icon: Receipt, stage: 3 },
  { key: 'sale', label: 'Продаж', icon: ShoppingCart, stage: 5 },
  { key: 'usage', label: "Використано на об'єкті", icon: PackageMinus, stage: 4 },
  { key: 'purchase', label: 'Закупівля', icon: Truck, stage: 4 },
]

/** Етап, який уже реалізовано: дії з `stage <= CURRENT_STAGE` активні. */
export const CURRENT_STAGE = 5

/** Контекст макета для сторінок: відкрити швидку дію (форму) з будь-якого місця. */
export type LayoutContext = { openQuickAction: (key: string, context?: QuickContext) => void }

/** Контекстне заповнення швидкої дії (напр. товар після закупівлі). */
export type QuickContext = { itemId?: string; objectId?: string }
