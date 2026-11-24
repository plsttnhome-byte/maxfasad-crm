export type Sortable = { id: string; sort: number; name: string }

/** Довідник у порядку показу: за `sort`, при рівності — за назвою. */
export function sortByOrder<T extends Sortable>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'uk'))
}

/**
 * Переміщує запис на одну позицію вгору чи вниз серед `items` (уже відсортованих)
 * і повертає лише ті записи, у яких змінився `sort` (нумерація 1…n).
 */
export function moveItem<T extends Sortable>(
  items: readonly T[],
  id: string,
  direction: 'up' | 'down',
): { id: string; sort: number }[] {
  const list = [...items]
  const index = list.findIndex((item) => item.id === id)
  const target = direction === 'up' ? index - 1 : index + 1
  if (index < 0 || target < 0 || target >= list.length) return []

  const moved = list[index]
  const other = list[target]
  if (!moved || !other) return []
  list[index] = other
  list[target] = moved

  return list
    .map((item, i) => ({ id: item.id, sort: i + 1, before: item.sort }))
    .filter((item) => item.sort !== item.before)
    .map(({ id: itemId, sort }) => ({ id: itemId, sort }))
}

/** Значення `sort` для нового запису — у кінець списку. */
export function nextSort(items: readonly Sortable[]): number {
  return items.reduce((max, item) => Math.max(max, item.sort), 0) + 1
}
