/**
 * ZIP-архів без стиснення (метод «stored») — засобами браузера, без залежностей.
 * Для резервної копії: фото вже стиснуті JPEG, а дані — невеликий JSON, тож стискати не треба.
 * Без ZIP64: до 65 535 файлів і до 4 ГБ (сховище фото на Free — 1 ГБ).
 */

export interface ZipEntry {
  /** Шлях усередині архіву, через «/» (UTF-8, зокрема кирилиця). */
  name: string
  data: Uint8Array
  /** Час зміни файлу (за замовчуванням — зараз). */
  date?: Date
}

const MAX_ENTRIES = 0xffff
const MAX_SIZE = 0xffffffff

let table: Uint32Array | null = null

/** CRC-32 (IEEE 802.3), як вимагає ZIP. */
export function crc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  const t = table
  let crc = 0xffffffff
  for (const byte of data) crc = (t[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Дата й час у форматі MS-DOS (точність 2 с, роки 1980–2107). */
function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107)
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/** Частини архіву по порядку — їх можна скласти в Blob, не копіюючи фото ще раз. */
export function zipParts(entries: readonly ZipEntry[]): Uint8Array[] {
  if (entries.length > MAX_ENTRIES) throw new Error('Забагато файлів для одного архіву')
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const size = entry.data.length
    if (size > MAX_SIZE || offset > MAX_SIZE) throw new Error('Архів завеликий (понад 4 ГБ)')
    const crc = crc32(entry.data)
    const { time, date } = dosDateTime(entry.date ?? new Date())

    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true) // local file header
    local.setUint16(4, 20, true) // version needed
    local.setUint16(6, 0x0800, true) // UTF-8 names
    local.setUint16(8, 0, true) // stored
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, size, true)
    local.setUint32(22, size, true)
    local.setUint16(26, name.length, true)
    local.setUint16(28, 0, true)
    parts.push(new Uint8Array(local.buffer), name, entry.data)

    const head = new DataView(new ArrayBuffer(46))
    head.setUint32(0, 0x02014b50, true) // central directory header
    head.setUint16(4, 20, true) // version made by
    head.setUint16(6, 20, true)
    head.setUint16(8, 0x0800, true)
    head.setUint16(10, 0, true)
    head.setUint16(12, time, true)
    head.setUint16(14, date, true)
    head.setUint32(16, crc, true)
    head.setUint32(20, size, true)
    head.setUint32(24, size, true)
    head.setUint16(28, name.length, true)
    // extra, comment, disk, internal attrs, external attrs — 0
    head.setUint32(42, offset, true)
    central.push(new Uint8Array(head.buffer), name)

    offset += 30 + name.length + size
  }

  const centralSize = central.reduce((sum, p) => sum + p.length, 0)
  if (offset > MAX_SIZE || offset + centralSize > MAX_SIZE)
    throw new Error('Архів завеликий (понад 4 ГБ)')
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true) // end of central directory
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  return [...parts, ...central, new Uint8Array(end.buffer)]
}

/** Готовий ZIP-файл для завантаження. */
export function zipBlob(entries: readonly ZipEntry[]): Blob {
  return new Blob(zipParts(entries) as BlobPart[], { type: 'application/zip' })
}

/**
 * Читання архіву «stored» (для перевірки копії й тестів): ім'я → вміст.
 * Перевіряє контрольні суми; стиснені файли не підтримує.
 */
export function unzipStored(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Це не ZIP-архів')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const decoder = new TextDecoder()
  const files = new Map<string, Uint8Array>()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Пошкоджений ZIP-архів')
    const method = view.getUint16(p + 10, true)
    const crc = view.getUint32(p + 16, true)
    const size = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    if (method !== 0) throw new Error(`Стиснений файл «${name}» не підтримується`)
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const data = bytes.subarray(start, start + size)
    if (crc32(data) !== crc) throw new Error(`Пошкоджений файл «${name}» в архіві`)
    files.set(name, data)
    p += 46 + nameLen + extraLen + commentLen
  }
  return files
}
