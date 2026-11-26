import { Wallet } from 'lucide-react'
import { PageHeader } from '@/components/shared/page'
import { GeneralExpensesSection } from '../expenses/expenses-section'
import { SalesSection } from '../sales/sales-section'

/**
 * Фінанси до етапу 8: тимчасові блоки «Продажі» і «Загальні витрати», щоб їх можна було
 * переглянути, змінити й скасувати. На етапі 8 їх замінять «Огляд» і «Операції».
 */
export function FinancePage() {
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Фінанси"
        description="Огляд (гроші, склад, прибуток) і єдиний список операцій з'являться на етапі 8."
      />
      <SalesSection />
      <GeneralExpensesSection />
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Wallet className="size-4" /> Витрати об'єктів — у картці кожного об'єкта, вкладка
        «Витрати».
      </p>
    </div>
  )
}
