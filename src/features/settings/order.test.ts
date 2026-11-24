import { describe, expect, it } from 'vitest'
import { moveItem, nextSort, sortByOrder } from './order'

const list = [
  { id: 'a', sort: 1, name: 'Робота' },
  { id: 'b', sort: 2, name: 'Оренда' },
  { id: 'c', sort: 3, name: 'Реклама' },
]

describe('moveItem', () => {
  it('міняє місцями з сусідом і повертає лише змінені записи', () => {
    expect(moveItem(list, 'b', 'up')).toEqual([
      { id: 'b', sort: 1 },
      { id: 'a', sort: 2 },
    ])
    expect(moveItem(list, 'b', 'down')).toEqual([
      { id: 'c', sort: 2 },
      { id: 'b', sort: 3 },
    ])
  })

  it('нічого не робить на краях списку й для невідомого запису', () => {
    expect(moveItem(list, 'a', 'up')).toEqual([])
    expect(moveItem(list, 'c', 'down')).toEqual([])
    expect(moveItem(list, 'x', 'up')).toEqual([])
  })

  it('виправляє однакові й пропущені номери', () => {
    const messy = [
      { id: 'a', sort: 5, name: 'А' },
      { id: 'b', sort: 5, name: 'Б' },
      { id: 'c', sort: 9, name: 'В' },
    ]
    expect(moveItem(messy, 'c', 'up')).toEqual([
      { id: 'a', sort: 1 },
      { id: 'c', sort: 2 },
      { id: 'b', sort: 3 },
    ])
  })
})

describe('sortByOrder і nextSort', () => {
  it('сортує за порядком, потім за назвою', () => {
    const items = [
      { id: '1', sort: 2, name: 'Б' },
      { id: '2', sort: 1, name: 'Я' },
      { id: '3', sort: 2, name: 'А' },
    ]
    expect(sortByOrder(items).map((i) => i.id)).toEqual(['2', '3', '1'])
  })

  it('дає номер у кінець списку', () => {
    expect(nextSort(list)).toBe(4)
    expect(nextSort([])).toBe(1)
  })
})
