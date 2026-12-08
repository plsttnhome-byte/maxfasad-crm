import { monthName } from '../compare'
import { formatSignedMoney } from '../format'
/**
 * Спільні функції часу для виправлень і погоджень: порівняння моментів до мікросекунди
 * (як у PostgreSQL) і київська дата моменту. Саму формулу виправлень рахує база (v_operations).
 */
const kyivDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' })

/**
 * Момент часу в мікросекундах — як у PostgreSQL (`Date` тримає лише мілісекунди; завершення
 * і зміна в одну мілісекунду інакше виглядали б однаковими).
 */
export function toMicros(iso: string): bigint {
  const m = /^(.*?T?\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:?\d\d)?$/.exec(iso.trim())
  if (!m?.[1]) return BigInt(new Date(iso).getTime()) * 1000n
  const base = Date.parse(`${m[1].replace(' ', 'T')}${m[3] ?? 'Z'}`)
  const fraction = (m[2] ?? '').padEnd(6, '0').slice(0, 6)
  return BigInt(base) * 1000n + BigInt(fraction)
}

/** Київська дата моменту часу. */
export function kyivDateOf(iso: string): string {
  return kyivDay.format(new Date(iso))
}

/**
 * Текст підтвердження скасування витрати чи матеріалу ЗАВЕРШЕНОГО об'єкта: фінальний прибуток не
 * змінюється, а різниця (стара − нова = +сума, бо нова — 0) іде у «Виправлення завершених об'єктів»
 * місяця скасування. `kopecks` — сума запису; `ym` — поточний місяць (`YYYY-MM`, Київ).
 */
export function completedCancelText(
  kind: 'expense' | 'usage',
  kopecks: number,
  ym: string,
): string {
  const diff = formatSignedMoney(kopecks, 'always', true)
  const what =
    kind === 'expense'
      ? 'Сума більше не рахується у «витрачено грошей».'
      : 'Кількість знову рахується на складі.'
  return `об'єкт завершено — його фінальний прибуток не зміниться. Різниця ${diff} піде у «Виправлення завершених об'єктів» за ${monthName(ym)}. ${what} Запис залишиться в історії як «скасовано».`
}
