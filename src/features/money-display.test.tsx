import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HistoryList } from '@/components/shared/history-list'
import { Money, RoundingNote } from '@/components/shared/money'
import type { HistoryRow } from '@/lib/history'

const plain = (s: string | null) => (s ?? '').replace(/[  ]/g, ' ')

describe('Money: колір і знак — за точним значенням', () => {
  it('збиток 0,40 грн — червоний «−0,40 грн», а не нейтральний «0 грн»', () => {
    render(<Money value={-40} sign="always" tone="auto" />)
    const el = screen.getByText((_, n) => n?.tagName === 'SPAN' && /0,40/.test(n.textContent ?? ''))
    expect(plain(el.textContent)).toBe('−0,40 грн')
    expect(el).toHaveClass('text-negative')
  })
  it('прибуток 0,40 грн — зелений «+0,40 грн»', () => {
    render(<Money value={40} sign="always" tone="auto" />)
    const el = screen.getByText((_, n) => n?.tagName === 'SPAN' && /0,40/.test(n.textContent ?? ''))
    expect(plain(el.textContent)).toBe('+0,40 грн')
    expect(el).toHaveClass('text-positive')
  })
  it('рівно 0 — нейтральний «0 грн»', () => {
    render(<Money value={0} sign="always" tone="auto" />)
    const el = screen.getByText('0 грн')
    expect(el).not.toHaveClass('text-positive')
    expect(el).not.toHaveClass('text-negative')
  })
  it('звичайно — цілі гривні; exact (картка оплати, витрати) — з копійками без «,00»', () => {
    const { rerender } = render(<Money value={125_050} />)
    expect(plain(screen.getByText(/1.251 грн/).textContent)).toBe('1 251 грн')
    rerender(<Money value={125_050} exact />)
    expect(plain(screen.getByText(/1.250,50 грн/).textContent)).toBe('1 250,50 грн')
    rerender(<Money value={80_000} exact />)
    expect(plain(screen.getByText(/800 грн/).textContent)).toBe('800 грн')
  })
})

describe('RoundingNote: пояснення лише за розбіжності', () => {
  const note =
    'Суми округлено до цілих гривень, тому сума рядків може відрізнятися від загального підсумку. Підсумок розраховується за точними сумами.'
  it('100,50 + 100,50 = 201 (показано 101 + 101 ≠ 201) — пояснення є', () => {
    render(<RoundingNote parts={[10_050, 10_050]} total={20_100} />)
    expect(screen.getByText(note)).toBeInTheDocument()
  })
  it('без розбіжності — нічого', () => {
    const { container } = render(<RoundingNote parts={[26_667, 13_333]} total={40_000} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Історія змін — точні суми', () => {
  it('800,10 → 800,40: видно зміну, а не «800 → 800»', () => {
    const row = {
      id: 'h1',
      owner_id: 'o',
      table_name: 'client_payments',
      record_id: 'p1',
      action: 'update',
      source: 'user',
      old_values: { amount: 800.1, date: '2026-12-01', comment: '' },
      new_values: { amount: 800.4, date: '2026-12-01', comment: '' },
      changed_at: '2026-12-07T10:00:00Z',
    } as unknown as HistoryRow
    render(<HistoryList rows={[row]} fields={{ amount: 'Сума' }} />)
    const line = screen.getByText('Сума:').parentElement!
    expect(plain(line.textContent)).toBe('Сума: 800,10→800,40 грн')
  })
})
