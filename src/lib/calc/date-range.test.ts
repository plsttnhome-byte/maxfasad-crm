import { describe, expect, it } from 'vitest'
import { inRange, isRangeActive, isRangeValid, NO_RANGE, quickRanges } from './date-range'

const byKey = (today: string) => Object.fromEntries(quickRanges(today).map((q) => [q.key, q]))

describe('quickRanges', () => {
  it('сьогодні, тиждень з понеділка, місяць до сьогодні, повний минулий місяць', () => {
    // 03.12.2026 — четвер
    const q = byKey('2026-12-03')
    expect(q.today).toMatchObject({ from: '2026-12-03', to: '2026-12-03' })
    expect(q.week).toMatchObject({ from: '2026-11-30', to: '2026-12-03' })
    expect(q.month).toMatchObject({ from: '2026-12-01', to: '2026-12-03' })
    expect(q['prev-month']).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('понеділок — тиждень з нього ж; неділя — з понеділка до неї', () => {
    expect(byKey('2026-11-30').week).toMatchObject({ from: '2026-11-30', to: '2026-11-30' })
    expect(byKey('2026-12-06').week).toMatchObject({ from: '2026-11-30', to: '2026-12-06' })
  })

  it('тиждень і минулий місяць через межу року', () => {
    const q = byKey('2027-01-02') // субота
    expect(q.week).toMatchObject({ from: '2026-12-28', to: '2027-01-02' })
    expect(q['prev-month']).toMatchObject({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('минулий місяць для березня — лютий (високосний рік)', () => {
    expect(byKey('2028-03-15')['prev-month']).toMatchObject({
      from: '2028-02-01',
      to: '2028-02-29',
    })
  })
})

describe('inRange', () => {
  const r = { from: '2026-11-01', to: '2026-11-30' }
  it('межі включно', () => {
    expect(inRange('2026-11-01', r)).toBe(true)
    expect(inRange('2026-11-30', r)).toBe(true)
    expect(inRange('2026-10-31', r)).toBe(false)
    expect(inRange('2026-12-01', r)).toBe(false)
  })
  it('лише «від» або лише «до»; без фільтра — усе', () => {
    expect(inRange('2030-01-01', { from: '2026-11-01', to: '' })).toBe(true)
    expect(inRange('2020-01-01', { from: '', to: '2026-11-30' })).toBe(true)
    expect(inRange('2026-12-01', { from: '', to: '2026-11-30' })).toBe(false)
    expect(inRange(null, NO_RANGE)).toBe(true)
    expect(inRange(null, r)).toBe(false)
  })
  it('активність і правильний порядок меж', () => {
    expect(isRangeActive(NO_RANGE)).toBe(false)
    expect(isRangeActive({ from: '2026-11-01', to: '' })).toBe(true)
    expect(isRangeValid({ from: '2026-11-02', to: '2026-11-01' })).toBe(false)
    expect(isRangeValid({ from: '2026-11-02', to: '' })).toBe(true)
  })
})
