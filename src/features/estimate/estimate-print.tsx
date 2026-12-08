import { createPortal } from 'react-dom'
import { kyivDateOf } from '@/lib/calc/corrections'
import { formatDate, formatMoneyExact, formatPrice, formatQty, todayKyiv } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useCompanySettings } from '../settings/api'
import type { EstimateLine } from './api'

/**
 * Друкована версія кошторису — ЛИШЕ частина «Для клієнта» (без плану витрат і собівартості).
 * На екрані прихована; під час друку (`window.print()`, «Зберегти як PDF» браузера) видна лише вона.
 */
export function EstimatePrint({
  lines,
  address,
  clientName,
  approvedAt,
}: {
  lines: readonly EstimateLine[]
  address: string
  clientName: string
  approvedAt: string | null
}) {
  const company = useCompanySettings()
  const total = lines.reduce((s, l) => s + toKopecks(l.amount), 0)
  return createPortal(
    <div className="print-area text-[12pt] text-foreground" data-testid="estimate-print">
      <header className="mb-6 flex items-start justify-between gap-6">
        <div>
          <p className="text-[16pt] font-semibold">{company.data?.company_name || 'MaxFasad'}</p>
          {company.data?.phone && <p>{company.data.phone}</p>}
        </div>
        <p>{formatDate(todayKyiv())}</p>
      </header>
      <h1 className="mb-1 text-[18pt] font-semibold">Кошторис</h1>
      <p>Об'єкт: {address}</p>
      <p className="mb-4">Замовник: {clientName}</p>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-foreground text-left">
            <th className="py-1.5 pr-2">№</th>
            <th className="py-1.5 pr-2">Назва</th>
            <th className="py-1.5 pr-2">Од.</th>
            <th className="py-1.5 pr-2 text-right">Кількість</th>
            <th className="py-1.5 pr-2 text-right">Ціна</th>
            <th className="py-1.5 text-right">Сума</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.id} className="border-b border-border align-top">
              <td className="py-1.5 pr-2">{i + 1}</td>
              <td className="py-1.5 pr-2">{l.name}</td>
              <td className="py-1.5 pr-2">{l.unit}</td>
              <td className="num py-1.5 pr-2 text-right">{formatQty(l.qty)}</td>
              <td className="num py-1.5 pr-2 text-right">{formatPrice(l.price)}</td>
              <td className="num py-1.5 text-right">{formatMoneyExact(toKopecks(l.amount))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td colSpan={5} className="py-2 pr-2 text-right">
              Разом
            </td>
            <td className="num py-2 text-right">{formatMoneyExact(total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-10">
        Погоджено з замовником:{' '}
        {approvedAt ? formatDate(kyivDateOf(approvedAt)) : '«____» ______________ 20___'}
      </p>
      <p className="mt-6">Підпис замовника: ______________________</p>
    </div>,
    document.body,
  )
}
