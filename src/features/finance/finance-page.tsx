import { useSearchParams } from 'react-router'
import { PageTabs } from '@/components/shared/fields'
import { OperationsTab } from './operations-tab'
import { OverviewTab } from './overview-tab'
import { usePeriod } from './period'
import { PeriodBar } from './period-bar'

type Tab = 'overview' | 'operations'

/**
 * Фінанси: компактна шапка (назва · вкладки · період одним рядком), далі одразу показники.
 * Один період для обох вкладок — «Огляд» і «Операції».
 */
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
    <div className="grid gap-3">
      <div className="flex items-center gap-3">
        <h1 className="font-display text-xl font-semibold sm:text-2xl">Фінанси</h1>
        <div className="ml-auto max-w-64 min-w-0 flex-1 md:max-w-none md:flex-none">
          <PageTabs
            label="Розділи фінансів"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'overview', label: 'Огляд' },
              { value: 'operations', label: 'Операції' },
            ]}
          />
        </div>
      </div>
      <PeriodBar key={`${period.from}:${period.to}`} period={period} onChange={setPeriod} />
      <div className="pt-1">
        {tab === 'overview' ? (
          <OverviewTab period={period} onPeriodChange={setPeriod} />
        ) : (
          <OperationsTab period={period} />
        )}
      </div>
    </div>
  )
}
