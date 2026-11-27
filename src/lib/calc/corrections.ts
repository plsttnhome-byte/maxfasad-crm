/**
 * Виправлення завершеного об'єкта — з operation_history, ті самі правила, що й у SQL етапу 6
 * (supabase/tests/stage6_completion.sql, міграція 20261126190726):
 * - лише записи витрат (`amount`) і матеріалів (`total_cost`) цього об'єкта;
 * - лише зміни після `completed_at`;
 * - виправлення = старе − нове (скасування: нове = 0); у копійках;
 * - рядок, де сума не змінилась (напр. зміна кількості — собівартість пише окремий запис
 *   перерахунку), не рахується, тож одна дія не потрапляє двічі;
 * - дата — київська дата фактичної зміни.
 * Фінальний прибуток це не змінює: виправлення йдуть окремим рядком у місяць зміни.
 */
import { toKopecks } from '@/lib/money'

export type HistoryLike = {
  id: string
  table_name: string
  record_id: string
  action: string
  source: string
  changed_at: string
  old_values: unknown
  new_values: unknown
}

export type Correction = {
  id: string
  table: 'expenses' | 'usages'
  recordId: string
  action: 'update' | 'cancel'
  source: 'user' | 'recost'
  changedAt: string
  /** Київська дата зміни, `YYYY-MM-DD`. */
  kyivDate: string
  /** Було / стало (копійки); для скасування `after` = 0. */
  before: number
  after: number
  /** Виправлення прибутку: before − after (копійки). */
  amount: number
}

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

/** Виправлення об'єкта з рядків історії (у порядку часу). */
export function correctionsFrom(
  rows: readonly HistoryLike[],
  objectId: string,
  completedAt: string | null,
): Correction[] {
  if (!completedAt) return []
  const done = toMicros(completedAt)
  const out: Correction[] = []
  for (const r of rows) {
    if (r.table_name !== 'expenses' && r.table_name !== 'usages') continue
    const field = r.table_name === 'expenses' ? 'amount' : 'total_cost'
    const before = (r.old_values ?? {}) as Record<string, unknown>
    const after = (r.new_values ?? {}) as Record<string, unknown>
    if (before.object_id !== objectId) continue
    if (!(toMicros(r.changed_at) > done)) continue
    const cancel = r.action === 'cancel'
    const oldK = toKopecks(before[field] as number | null)
    const newK = cancel ? 0 : toKopecks(after[field] as number | null)
    if (!cancel && JSON.stringify(before[field]) === JSON.stringify(after[field])) continue
    out.push({
      id: r.id,
      table: r.table_name,
      recordId: r.record_id,
      action: cancel ? 'cancel' : 'update',
      source: r.source === 'recost' ? 'recost' : 'user',
      changedAt: r.changed_at,
      kyivDate: kyivDateOf(r.changed_at),
      before: oldK,
      after: newK,
      amount: oldK - newK,
    })
  }
  return out.sort((a, b) => {
    const d = toMicros(a.changedAt) - toMicros(b.changedAt)
    return d < 0n ? -1 : d > 0n ? 1 : 0
  })
}
