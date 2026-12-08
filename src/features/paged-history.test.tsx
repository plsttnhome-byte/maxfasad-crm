import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { CancelledBlock, PagedRows } from '@/components/shared/paged-history'

type Row = { id: number; cancelled: boolean; text: string }

const make = (n: number, cancelled = false, from = 1): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    id: from + i,
    cancelled,
    text: `${cancelled ? 'Скасований' : 'Запис'} ${from + i}`,
  }))

/** Як у CRM: пошук — по всій історії, далі активні по 10 і окремий блок скасованих. */
function History({ rows }: { rows: Row[] }) {
  const [q, setQ] = useState('')
  const found = rows.filter((r) => r.text.includes(q))
  const active = found.filter((r) => !r.cancelled)
  const cancelled = found.filter((r) => r.cancelled)
  const list = (label: string) => (items: readonly Row[]) => (
    <ul aria-label={label}>
      {items.map((r) => (
        <li key={r.id}>{r.text}</li>
      ))}
    </ul>
  )
  return (
    <>
      <input aria-label="Пошук" value={q} onChange={(e) => setQ(e.target.value)} />
      <PagedRows rows={active} resetKey={q} empty={<p>Нічого не знайдено</p>}>
        {list('Активні')}
      </PagedRows>
      <CancelledBlock rows={cancelled} resetKey={q}>
        {list('Скасовані')}
      </CancelledBlock>
    </>
  )
}

const shown = (label: string) =>
  within(screen.getByRole('list', { name: label }))
    .getAllByRole('listitem')
    .map((li) => li.textContent)

describe('Історії: по 10 із «Показати ще», скасовані — окремим блоком унизу', () => {
  it('10 → 20 → 25: нові додаються до попередніх, кнопка зникає в кінці', () => {
    render(<History rows={make(25)} />)
    expect(shown('Активні')).toHaveLength(10)
    expect(shown('Активні')[0]).toBe('Запис 1')
    expect(screen.getByText('Показано 10 з 25')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    expect(shown('Активні')).toEqual(make(20).map((r) => r.text))
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    expect(shown('Активні')).toHaveLength(25)
    expect(screen.queryByRole('button', { name: 'Показати ще' })).not.toBeInTheDocument()
  })

  it('10 і менше — без кнопки; пошук шукає по всій історії й починає знову з 10', () => {
    render(<History rows={make(25)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    // «Запис 23» ще не показаний, але пошук його знаходить
    fireEvent.change(screen.getByLabelText('Пошук'), { target: { value: 'Запис 23' } })
    expect(shown('Активні')).toEqual(['Запис 23'])
    expect(screen.queryByRole('button', { name: 'Показати ще' })).not.toBeInTheDocument()
    // пошук знову порожній — лише перші 10
    fireEvent.change(screen.getByLabelText('Пошук'), { target: { value: '' } })
    expect(shown('Активні')).toHaveLength(10)
    fireEvent.change(screen.getByLabelText('Пошук'), { target: { value: 'нема' } })
    expect(screen.getByText('Нічого не знайдено')).toBeInTheDocument()
  })

  it('скасовані не змішуються з активними: згорнутий блок унизу, усередині — теж по 10', () => {
    render(<History rows={[...make(3), ...make(14, true, 100)]} />)
    expect(shown('Активні')).toEqual(['Запис 1', 'Запис 2', 'Запис 3'])
    expect(screen.queryByText(/Скасований/)).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Скасовані операції (14)' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // блок — після активного списку
    expect(
      screen.getByRole('list', { name: 'Активні' }).compareDocumentPosition(toggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(shown('Скасовані')).toHaveLength(10)
    expect(shown('Скасовані')[0]).toBe('Скасований 100')
    // «Показати ще» лише одна — у блоці скасованих (активних лише 3)
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    expect(shown('Скасовані')).toHaveLength(14)
    expect(screen.queryByRole('button', { name: 'Показати ще' })).not.toBeInTheDocument()
    expect(shown('Активні')).toHaveLength(3)
    // згорнути
    fireEvent.click(toggle)
    expect(screen.queryByText(/Скасований/)).not.toBeInTheDocument()
  })

  it('«Показати менше»: 30 → 20 → 10, на перших 10 кнопки немає; пошук не скидається', () => {
    render(<History rows={make(35)} />)
    const less = () => screen.queryByRole('button', { name: 'Показати менше' })
    expect(less()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    expect(shown('Активні')).toHaveLength(30)
    fireEvent.click(less()!)
    expect(shown('Активні')).toEqual(make(20).map((r) => r.text))
    expect(screen.getByText('Показано 20 з 35')).toBeInTheDocument()
    fireEvent.click(less()!)
    expect(shown('Активні')).toHaveLength(10)
    expect(less()).not.toBeInTheDocument()

    // у кінці списку (35 з 35) — лише «Показати менше»: 35 → 30
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    expect(shown('Активні')).toHaveLength(35)
    expect(screen.queryByRole('button', { name: 'Показати ще' })).not.toBeInTheDocument()
    fireEvent.click(less()!)
    expect(shown('Активні')).toHaveLength(30)

    // пошук лишається, коли показ зменшують
    fireEvent.change(screen.getByLabelText('Пошук'), { target: { value: 'Запис 1' } }) // 1, 10–19
    fireEvent.click(screen.getByRole('button', { name: 'Показати ще' }))
    expect(shown('Активні')).toHaveLength(11)
    fireEvent.click(less()!)
    expect(shown('Активні')).toHaveLength(10)
    expect(screen.getByLabelText('Пошук')).toHaveValue('Запис 1')
    expect(shown('Активні').every((t) => t?.startsWith('Запис 1'))).toBe(true)
  })

  it('«Показати менше» і в блоці скасованих — окремо від активних', () => {
    render(<History rows={[...make(25), ...make(25, true, 100)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Скасовані операції (25)' }))
    const block = screen.getByRole('region', { name: 'Скасовані операції' })
    fireEvent.click(within(block).getByRole('button', { name: 'Показати ще' }))
    expect(shown('Скасовані')).toHaveLength(20)
    expect(shown('Активні')).toHaveLength(10)
    fireEvent.click(within(block).getByRole('button', { name: 'Показати менше' }))
    expect(shown('Скасовані')).toHaveLength(10)
    expect(within(block).queryByRole('button', { name: 'Показати менше' })).not.toBeInTheDocument()
  })

  it('скасованих немає — блоку немає; пошук рахує скасовані по всій історії', () => {
    render(<History rows={[...make(2), ...make(1, true, 50)]} />)
    expect(screen.getByRole('button', { name: 'Скасовані операції (1)' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Пошук'), { target: { value: 'Запис' } })
    expect(screen.queryByRole('button', { name: /Скасовані операції/ })).not.toBeInTheDocument()
  })
})
