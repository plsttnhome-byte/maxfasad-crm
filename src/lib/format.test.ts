import { describe, expect, it } from 'vitest'
import { formatDate, formatMoney, formatSignedMoney, parseMoney, todayKyiv } from './format'

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ')

describe('formatMoney', () => {
  it('форматує копійки як гривні з пробілами між тисячами', () => {
    expect(plain(formatMoney(10_000_000))).toBe('100 000 грн')
    expect(plain(formatMoney(120_050))).toBe('1 200,5 грн')
    expect(formatMoney(0)).toBe('0 грн')
  })
})

describe('parseMoney', () => {
  it('розбирає звичні формати введення в копійки', () => {
    expect(parseMoney('1 200,50')).toBe(120_050)
    expect(parseMoney('1200.5')).toBe(120_050)
    expect(parseMoney('1\u00a0200')).toBe(120_000)
    expect(parseMoney('0,01')).toBe(1)
    expect(parseMoney('30000')).toBe(3_000_000)
  })

  it('відхиляє некоректні значення', () => {
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('-5')).toBeNull()
    expect(parseMoney('1,234')).toBeNull()
    expect(parseMoney('abc')).toBeNull()
    expect(parseMoney('1,2,3')).toBeNull()
  })

  it('не має похибок float', () => {
    expect(parseMoney('0,1')! + parseMoney('0,2')!).toBe(30)
  })
})

describe('formatDate', () => {
  it('показує ділову дату у форматі дд.мм.рррр без зсуву', () => {
    expect(formatDate('2026-03-31')).toBe('31.03.2026')
    expect(formatDate('2026-01-01')).toBe('01.01.2026')
  })
})

describe('todayKyiv', () => {
  it('рахує дату за київським часом', () => {
    // 22:30 UTC 31 березня = вже 1 квітня в Києві (UTC+3 влітку)
    expect(todayKyiv(new Date('2026-03-31T22:30:00Z'))).toBe('2026-04-01')
  })
})

describe('formatSignedMoney', () => {
  it('ставить типографський мінус і плюс за потреби', () => {
    expect(plain(formatSignedMoney(-230_000))).toBe('−2 300 грн')
    expect(plain(formatSignedMoney(4_545_000))).toBe('45 450 грн')
    expect(plain(formatSignedMoney(4_545_000, 'always'))).toBe('+45 450 грн')
    expect(plain(formatSignedMoney(-150_000, 'never'))).toBe('1 500 грн')
    expect(formatSignedMoney(0, 'always')).toBe('0 грн')
  })
})
