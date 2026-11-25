import { Wallet } from 'lucide-react'
import { PageHeader } from '@/components/shared/page'
import { GeneralExpensesSection } from '../expenses/expenses-section'

/**
 * Фінанси до етапу 8: поки лише загальні витрати (без об'єкта), щоб їх можна було
 * переглянути, змінити й скасувати. Огляд і єдиний список операцій — етап 8.
 */
export function FinancePage() {
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Фінанси"
        description="Огляд (гроші, склад, прибуток) і єдиний список операцій з'являться на етапі 8."
      />
      <GeneralExpensesSection />
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Wallet className="size-4" /> Витрати об'єктів — у картці кожного об'єкта, вкладка
        «Витрати».
      </p>
    </div>
  )
}
