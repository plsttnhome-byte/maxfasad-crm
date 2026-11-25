/** Підказка дублікатів клієнтів: той самий телефон або дуже схоже ім'я. Не блокує створення. */
export type ClientLike = { id: string; name: string; phone: string; phone_extra?: string }

/** Останні 9 цифр номера: «+380 67 123-45-67» і «067 123 45 67» — один номер. */
export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 9 ? digits.slice(-9) : ''
}

const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’'ʼ`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] ?? 0
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j] ?? 0
      prev[j] = Math.min(up + 1, (prev[j - 1] ?? 0) + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = up
    }
  }
  return prev[b.length] ?? 0
}

export type DuplicateHint = { client: ClientLike; reason: 'phone' | 'name' }

export function findDuplicates(
  input: { name: string; phone: string },
  clients: readonly ClientLike[],
  excludeId?: string,
): DuplicateHint[] {
  const key = phoneKey(input.phone)
  const name = normName(input.name)
  const hints: DuplicateHint[] = []
  for (const c of clients) {
    if (c.id === excludeId) continue
    if (key && (phoneKey(c.phone) === key || phoneKey(c.phone_extra ?? '') === key)) {
      hints.push({ client: c, reason: 'phone' })
      continue
    }
    const other = normName(c.name)
    if (name.length >= 4 && other.length >= 4) {
      const close = name === other || levenshtein(name, other) <= (name.length > 8 ? 2 : 1)
      if (close) hints.push({ client: c, reason: 'name' })
    }
  }
  return hints.slice(0, 3)
}
