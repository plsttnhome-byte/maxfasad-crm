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
