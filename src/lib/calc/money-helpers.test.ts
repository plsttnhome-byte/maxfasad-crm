import { describe, expect, it } from 'vitest'
import { kopecksToInput, toHryvnias, toKopecks } from '../money'
import { findDuplicates, phoneKey } from './dedup'

describe('гроші між базою й інтерфейсом', () => {
  it('переводить гривні з бази в копійки без похибок float', () => {
    expect(toKopecks(1200.5)).toBe(120_050)
    expect(toKopecks('0.1')).toBe(10)
    expect(toKopecks(0.29)).toBe(29)
    expect(toKopecks(null)).toBe(0)
  })

  it('переводить копійки в гривні для запису', () => {
    expect(toHryvnias(120_050)).toBe('1200.50')
    expect(toHryvnias(5)).toBe('0.05')
    expect(toHryvnias(-230_000)).toBe('-2300.00')
  })

  it('заповнює поле суми для зміни', () => {
    expect(kopecksToInput(3_000_000).replace(/\s/g, ' ')).toBe('30 000')
    expect(kopecksToInput(120_050).replace(/\s/g, ' ')).toBe('1 200,5')
    expect(kopecksToInput(120_005).replace(/\s/g, ' ')).toBe('1 200,05')
    expect(kopecksToInput(null)).toBe('')
  })
})

describe('підказка дублікатів клієнтів', () => {
  const clients = [
    { id: '1', name: 'Петро Коваль', phone: '+380 67 123-45-67' },
    { id: '2', name: 'Олена Мельник', phone: '' },
    { id: '3', name: 'Іван', phone: '', phone_extra: '0501112233' },
  ]

  it('бачить той самий номер у різних форматах', () => {
    expect(phoneKey('067 123 45 67')).toBe(phoneKey('+380671234567'))
    expect(findDuplicates({ name: 'Хтось', phone: '0671234567' }, clients)[0]?.client.id).toBe('1')
    expect(findDuplicates({ name: '', phone: '+380 50 111 22 33' }, clients)[0]?.client.id).toBe(
      '3',
    )
  })

  it('бачить схоже ім’я, але не короткі збіги', () => {
    expect(findDuplicates({ name: 'олена мельник', phone: '' }, clients)[0]?.reason).toBe('name')
    expect(findDuplicates({ name: 'Петро Ковальь', phone: '' }, clients)[0]?.client.id).toBe('1')
    expect(findDuplicates({ name: 'Іва', phone: '' }, clients)).toEqual([])
    expect(findDuplicates({ name: 'Марія Шевчук', phone: '' }, clients)).toEqual([])
  })

  it('не підказує сам запис під час зміни', () => {
    expect(findDuplicates({ name: 'Петро Коваль', phone: '' }, clients, '1')).toEqual([])
  })
})
