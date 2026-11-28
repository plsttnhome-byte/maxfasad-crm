import { useSearchParams } from 'react-router'
import { Segmented } from '@/components/shared/fields'
import { PageHeader } from '@/components/shared/page'
import { OperationsTab } from './operations-tab'
import { OverviewTab } from './overview-tab'
import { usePeriod } from './period'
import { PeriodPicker } from './period-picker'

type Tab = 'overview' | 'operations'

/** Фінанси: один період для обох вкладок — «Огляд» (гроші, склад, прибуток) і «Операції». */
export function FinancePage() {
  const [params, setParams] = useSearchParams()
  const [period, setPeriod] = usePeriod()
  const tab: Tab = params.get('tab') === 'operations' ? 'operations' : 'overview'

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params)
    if (t === 'overview') next.delete('tab')
    else next.set('tab', t)
    setParams(next, { replace: true })
  }

  return (
    <div className="grid gap-4">
      <PageHeader title="Фінанси" />
      <Segmented
        label="Розділи фінансів"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'overview', label: 'Огляд' },
          { value: 'operations', label: 'Операції' },
        ]}
      />
      <PeriodPicker key={`${period.from}:${period.to}`} period={period} onChange={setPeriod} />
      {tab === 'overview' ? <OverviewTab period={period} /> : <OperationsTab period={period} />}
    </div>
  )
}
