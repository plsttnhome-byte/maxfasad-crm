import { z } from 'zod'
import type { DictTable } from './api'

export type DictConfig = {
  table: DictTable
  title: string
  description: string
  placeholder: string
  maxLength: number
  /** Категорії: позначка «питати, що саме купили». */
  withRequiresTitle?: boolean
  /** Перед приховуванням — підтвердження з тим, де запис уже використовується. */
  confirmHide?: boolean
}

export const DICTIONARIES = {
  categories: {
    table: 'expense_categories',
    title: 'Категорії витрат',
    description:
      'Порядок тут — порядок у формі витрати. Категорію, яку ще не використовували, можна видалити; ту, що вже є у витратах чи кошторисах, — лише сховати: старі записи залишаться з нею.',
    placeholder: 'Нова категорія',
    maxLength: 60,
    withRequiresTitle: true,
    confirmHide: true,
  },
  statuses: {
    table: 'object_statuses',
    title: "Статуси об'єктів",
    description:
      "Статуси не видаляються, лише ховаються. «Завершено» ставиться кнопкою «Завершити об'єкт», його можна тільки перейменувати.",
    placeholder: 'Новий статус',
    maxLength: 50,
  },
  units: {
    table: 'units',
    title: 'Одиниці виміру',
    description: 'Одиниці для товарів і кошторису. Їх не можна видалити, лише сховати.',
    placeholder: 'Нова одиниця, напр. «пачка»',
    maxLength: 30,
  },
} satisfies Record<string, DictConfig>

export function nameSchema(maxLength: number) {
  return z.string().trim().min(1, 'Вкажіть назву').max(maxLength, `Не більше ${maxLength} символів`)
}
