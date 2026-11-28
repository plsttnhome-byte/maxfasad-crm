import { describe, expect, it } from 'vitest'
import { kyivDateOf, toMicros } from './corrections'

// Сама формула виправлень — у v_operations (тести: supabase/tests/stage6_completion.sql,
// stage8_finance.sql). Тут — лише спільні функції часу, якими користується інтерфейс.
describe('час для порівнянь і місяців', () => {
  it('мікросекунди, як у PostgreSQL; формат часу з бази', () => {
    const done = toMicros('2026-11-26T19:17:29.483713+00:00')
    expect(toMicros('2026-11-26T19:17:29.484313+00:00') > done).toBe(true) // та сама мілісекунда
    expect(toMicros('2026-11-26T19:17:29.4837+00:00') < done).toBe(true) // на 13 мкс раніше
    expect(toMicros('2026-11-26 19:17:29.5+00')).toBe(toMicros('2026-11-26T19:17:29.500000Z'))
  })

  it('дата — київська: 23:30 31.10 за Києвом — жовтень, 00:30 1.11 — листопад', () => {
    expect(kyivDateOf('2026-10-31T21:30:00Z')).toBe('2026-10-31') // EET (UTC+2)
    expect(kyivDateOf('2026-10-31T22:30:00Z')).toBe('2026-11-01')
  })
})
