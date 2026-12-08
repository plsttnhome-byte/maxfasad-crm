import type { Measure, Op, OpKind } from '@/lib/calc/finance'
import { formatMoney, formatQty } from '@/lib/format'
import { adjustReasonLabel } from '../stock/adjustments'

export const KIND_LABEL: Record<OpKind, string> = {
  payment: 'Оплата',
  sale: 'Продаж',
  purchase: 'Закупівля',
  expense: 'Витрата',
  usage: "Використано на об'єкті",
  completion: "Завершення об'єкта",
  correction: "Виправлення завершеного об'єкта",
  adjustment: 'Списання зі складу',
}

/** Назва рядка: що це за операція. */
export function opTitle(o: Op): string {
  switch (o.kind) {
    case 'payment':
      return `Оплата · ${o.objectAddress ?? ''}`
    case 'sale':
      return `Продаж · ${o.party ?? 'Роздріб'}`
    case 'purchase':
      return `Закупівля · ${o.itemName ?? ''}`
    case 'expense':
      return [o.categoryName ?? 'Витрата', o.title].filter(Boolean).join(' · ')
    case 'usage':
      return `Використано · ${o.itemName ?? ''}`
    case 'completion':
      return `Завершено · ${o.objectAddress ?? ''}`
    case 'correction':
      return `Виправлення · ${o.sourceTable === 'objects' ? 'вартість робіт' : (o.categoryName ?? o.itemName ?? '')}`
    case 'adjustment':
      // старі скасовані перерахунки зберігають свою назву
      return o.title === 'count'
        ? `${adjustReasonLabel(o.title)} · ${o.itemName ?? ''}`
        : `Списання · ${o.itemName ?? ''}`
  }
}

/** Одиниці товарів: id товару → назва одиниці (з довідника, через наявний список товарів). */
export type UnitLookup = ReadonlyMap<string, string>

/** «20 мішок» — кількість з одиницею товару; без відомої одиниці — лише число. */
function qtyText(o: Op, units?: UnitLookup): string {
  const unit = o.itemId ? units?.get(o.itemId) : undefined
  return [formatQty(o.qty), unit].filter(Boolean).join(' ')
}

/** Деталі рядка: об'єкт, кількість, коментар — без дати (дата окремо). */
export function opDetails(o: Op, units?: UnitLookup): string {
  const parts: string[] = []
  switch (o.kind) {
    case 'payment':
      if (o.party) parts.push(o.party)
      break
    case 'sale':
      if (o.itemName) parts.push(o.itemName)
      break
    case 'purchase':
      if (o.qty !== null) parts.push(qtyText(o, units))
      break
    case 'expense':
      parts.push(o.objectAddress ?? "загальна, без об'єкта")
      break
    case 'usage':
      if (o.qty !== null) parts.push(`${qtyText(o, units)} → ${o.objectAddress ?? ''}`)
      break
    case 'completion':
      parts.push(`вартість робіт ${formatMoney(o.revenue)}`)
      if (o.party) parts.push(o.party)
      break
    case 'correction':
      parts.push(o.objectAddress ?? '')
      parts.push(
        o.newValue === null
          ? `скасовано (${formatMoney(o.oldValue ?? 0)})`
          : `${formatMoney(o.oldValue ?? 0)} → ${formatMoney(o.newValue)}`,
      )
      if (o.title === 'recost') parts.push('собівартість оновлено автоматично')
      break
    case 'adjustment': {
      parts.push(adjustReasonLabel(o.title))
      if (o.qty !== null) {
        const unit = o.itemId ? units?.get(o.itemId) : undefined
        const q = [formatQty(Math.abs(o.qty)), unit].filter(Boolean).join(' ')
        parts.push(o.qty < 0 ? `−${q}` : `+${q}`)
      }
      break
    }
  }
  if (o.comment) parts.push(o.comment)
  return parts.filter(Boolean).join(' · ')
}

export type OpAmount = {
  value: number
  sign: 'auto' | 'always' | 'never'
  tone: 'auto' | 'neutral' | 'positive' | 'negative'
  /** Підпис під сумою для операцій без руху грошей. */
  note?: string
}

/** Сума рядка: за обраним показником (деталізація) або типова для списку операцій. */
export function opAmount(o: Op, measure?: Measure): OpAmount {
  if (measure === 'profit') return { value: o.profit, sign: 'always', tone: 'auto' }
  if (measure === 'moneyOut') return { value: o.moneyOut, sign: 'never', tone: 'neutral' }
  if (measure) return { value: o[measure], sign: 'never', tone: 'neutral' }
  if (o.moneyIn !== 0) return { value: o.moneyIn, sign: 'always', tone: 'positive' }
  if (o.moneyOut !== 0) return { value: -o.moneyOut, sign: 'auto', tone: 'neutral' }
  if (o.kind === 'usage')
    return { value: o.stockOutObjects, sign: 'never', tone: 'neutral', note: 'зі складу' }
  // коригування без руху грошей: списання — втрата прибутку; надлишок — лише на склад, не дохід
  if (o.kind === 'adjustment')
    return o.stockAdjust < 0
      ? { value: o.stockAdjust, sign: 'always', tone: 'auto', note: 'списання складу' }
      : { value: o.stockAdjust, sign: 'always', tone: 'neutral', note: 'на склад' }
  return { value: o.profit, sign: 'always', tone: 'auto', note: 'прибуток' }
}
