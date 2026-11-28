/**
 * Повне посторінкове завантаження з Supabase (PostgREST віддає не більше `max_rows` рядків
 * на запит — за замовчуванням 1 000 — і решту мовчки обрізає).
 *
 * - запит має бути впорядкований за унікальним стабільним ключем (інакше сторінки «пливуть»);
 * - кожна сторінка просить точну кількість рядків (`count: 'exact'`): завантаження триває, доки не
 *   отримано стільки рядків, скільки їх є, — тож працює й тоді, коли сервер віддає менше за PAGE_SIZE;
 * - дублікати (рядок зсунувся між сторінками) відкидаються за ключем;
 * - якщо за час завантаження кількість змінилась або унікальних рядків не стільки, скільки
 *   має бути, — завантаження повторюється; після кількох спроб — зрозуміла помилка, а не
 *   неповні суми.
 */
export const PAGE_SIZE = 1000
const MAX_ATTEMPTS = 3

export type PageResult<T> = { data: T[] | null; error: unknown; count?: number | null }

export async function fetchAllPages<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  key: (row: T) => string,
  pageSize = PAGE_SIZE,
): Promise<T[]> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rows = new Map<string, T>()
    let expected: number | null = null
    let changed = false
    let offset = 0
    for (;;) {
      const { data, error, count } = await page(offset, offset + pageSize - 1)
      if (error) throw error
      const chunk = data ?? []
      if (expected === null) expected = count ?? null
      else if (count !== undefined && count !== null && count !== expected) changed = true
      for (const r of chunk) {
        const k = key(r)
        if (!rows.has(k)) rows.set(k, r)
      }
      offset += chunk.length
      if (changed || chunk.length === 0) break
      if (expected !== null ? offset >= expected : chunk.length < pageSize) break
    }
    if (!changed && (expected === null || rows.size === expected)) return [...rows.values()]
  }
  throw new Error('Дані змінювались під час завантаження. Оновіть сторінку.')
}
