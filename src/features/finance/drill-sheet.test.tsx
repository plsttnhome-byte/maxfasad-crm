import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { Drill } from './drill'
import { DrillSheet } from './drill-sheet'

/** Дві групи з різними знаками: +6 000 і −4 000, разом +2 000 (як у «Виправленнях»). */
function drill(noShares: boolean): Drill {
  return {
    title: "Виправлення завершених об'єктів",
    measure: 'profit',
    by: 'object',
    signed: true,
    noShares,
    total: 200_000,
    groups: [
      { key: 'a', label: 'Буча', total: 600_000, rows: [] },
      { key: 'b', label: 'Вишгород', total: -400_000, rows: [] },
    ],
    rows: [],
  }
}

function show(d: Drill) {
  const client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DrillSheet drill={d} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('З-3: частки груп у деталізації', () => {
  it('«Виправлення» (noShares): лише кількість записів і сума, без %', async () => {
    show(drill(true))
    const panel = await screen.findByRole('dialog')
    const bucha = within(panel).getByRole('button', { name: /Буча/ })
    expect(bucha).toHaveTextContent('0 записів')
    expect(bucha).toHaveTextContent(/\+6\s000 грн/)
    expect(panel).not.toHaveTextContent('%')
  })

  it('без noShares — частки лишаються (300,0 % і −200,0 %)', async () => {
    show(drill(false))
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByRole('button', { name: /Буча/ })).toHaveTextContent(/300,0\s%/)
    expect(within(panel).getByRole('button', { name: /Вишгород/ })).toHaveTextContent(/−200,0\s%/)
  })
})
