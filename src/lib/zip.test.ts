import { describe, expect, it } from 'vitest'
import { crc32, unzipStored, zipParts } from './zip'

const bytes = (s: string) => new TextEncoder().encode(s)
const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

describe('crc32', () => {
  it('дає стандартне значення', () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array())).toBe(0)
  })
})

describe('zip', () => {
  it('архів читається назад без втрат, з кириличними іменами', () => {
    const photo = new Uint8Array(70_000).map((_, i) => (i * 31) % 256)
    const zip = join(
      zipParts([
        { name: 'data.json', data: bytes('{"a":1}') },
        { name: 'ПРОЧИТАЙ.txt', data: bytes('Копія даних MaxFasad CRM') },
        { name: 'photos/u/o/1.jpg', data: photo },
        { name: 'порожній.txt', data: new Uint8Array() },
      ]),
    )
    const files = unzipStored(zip)
    expect([...files.keys()]).toEqual([
      'data.json',
      'ПРОЧИТАЙ.txt',
      'photos/u/o/1.jpg',
      'порожній.txt',
    ])
    expect(new TextDecoder().decode(files.get('ПРОЧИТАЙ.txt'))).toBe('Копія даних MaxFasad CRM')
    expect(files.get('photos/u/o/1.jpg')).toEqual(photo)
    expect(files.get('порожній.txt')?.length).toBe(0)
  })

  it('має стандартні сигнатури й позначку UTF-8', () => {
    const zip = join(
      zipParts([{ name: 'a.txt', data: bytes('x'), date: new Date(2026, 11, 11, 9, 30, 10) }]),
    )
    const view = new DataView(zip.buffer)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    expect(view.getUint16(6, true)).toBe(0x0800)
    expect(view.getUint16(8, true)).toBe(0) // stored
    expect(view.getUint16(10, true)).toBe((9 << 11) | (30 << 5) | 5)
    expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 11)
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50)
  })

  it('помічає пошкоджений файл і не-ZIP', () => {
    const zip = join(zipParts([{ name: 'a.txt', data: bytes('hello') }]))
    zip[35] = (zip[35] as number) ^ 0xff // перший байт даних (30 + довжина імені)
    expect(() => unzipStored(zip)).toThrow('Пошкоджений файл «a.txt»')
    expect(() => unzipStored(bytes('not a zip at all, definitely not'))).toThrow('Це не ZIP')
  })
})
