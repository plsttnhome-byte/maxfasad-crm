import { createContext, useContext } from 'react'

/** Складські дії, перед якими база може показати, як зміниться собівартість інших записів. */
export type StockAction =
  | 'save_purchase'
  | 'cancel_purchase'
  | 'save_usage'
  | 'cancel_usage'
  | 'save_sale'
  | 'cancel_sale'
  | 'save_stock_adjustment'
  | 'cancel_stock_adjustment'

/** Інший запис, собівартість якого зміниться (відповідь `preview_stock_change`). */
export type StockChange = {
  id: string
  kind: 'usage' | 'sale' | 'adjustment'
  date: string
  item: string
  target: string
  completed: boolean
  old: number | null
  new: number | null
}

/**
 * Перед збереженням: якщо зміна перерахує собівартість ІНШИХ записів (задня дата, виправлення
 * закупівлі, скасування) — показати список «було → стане» і зберегти лише після «Зберегти».
 * Відмова → `ChangeDeclined` (форма лишається відкритою без повідомлення). Нових записів сьогоднішньою
 * датою це не стосується: список порожній — збереження йде одразу.
 */
export type ConfirmStockChange = (
  action: StockAction,
  args: Record<string, unknown>,
) => Promise<void>

/** Без провайдера (тести окремих форм) — без попереднього перегляду. */
export const StockEffectsContext = createContext<ConfirmStockChange>(async () => {})

export function useConfirmStockChange(): ConfirmStockChange {
  return useContext(StockEffectsContext)
}
