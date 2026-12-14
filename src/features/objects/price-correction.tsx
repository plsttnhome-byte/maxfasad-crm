import { useState } from 'react'
import { toast } from 'sonner'
import { AmountInput, ConfirmDialog, FormSheet, ImpactNote } from '@/components/shared/form'
import { Money } from '@/components/shared/money'
import { Button } from '@/components/ui/button'
import { monthLocative } from '@/lib/compare'
import { errorMessage } from '@/lib/errors'
import { formatMoney, formatSignedMoney, parseMoney, todayKyiv } from '@/lib/format'
import { kopecksToInput, toHryvnias, toKopecks } from '@/lib/money'
import type { ObjectRow } from './api'
import { useCorrectCompletedPrice } from './completion-api'

/**
 * Виправлення загальної суми завершеного об'єкта: два кроки — нова сума, потім окреме
 * підтвердження «було → стане». Завершення й статус не змінюються; різниця — у виправленнях
 * поточного місяця (база: `correct_completed_price`).
 */
export function CorrectPriceFlow({
  o,
  open,
  onOpenChange,
  actualProfit,
}: {
  o: Pick<ObjectRow, 'id' | 'price'>
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Актуальний фінальний прибуток (знімок + виправлення), копійки. */
  actualProfit: number
}) {
  const correct = useCorrectCompletedPrice()
  const [value, setValue] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [touched, setTouched] = useState(false)

  const oldPrice = toKopecks(o.price)
  const newPrice = parseMoney(value)
  const diff = newPrice === null ? 0 : newPrice - oldPrice
  const error =
    newPrice === null
      ? 'Вкажіть суму, напр. 12000 або 12 000,50'
      : newPrice === oldPrice
        ? 'Це поточна вартість — змінювати нічого'
        : null
  const month = `у ${monthLocative(todayKyiv().slice(0, 7))}`

  const close = () => {
    setConfirming(false)
    setValue('')
    setTouched(false)
    onOpenChange(false)
  }

  return (
    <>
      <FormSheet
        open={open && !confirming}
        onOpenChange={(v) => {
          if (!v) close()
          else onOpenChange(true)
        }}
        title="Виправити загальну суму"
        description="Об'єкт лишається завершеним. Різниця піде у «Виправлення завершених об'єктів» поточного місяця, попередня вартість збережеться в історії."
        footer={
          <>
            <Button variant="outline" size="lg" onClick={close}>
              Скасувати
            </Button>
            <Button
              size="lg"
              onClick={() => {
                setTouched(true)
                if (!error) setConfirming(true)
              }}
            >
              Далі
            </Button>
          </>
        }
      >
        <p className="text-sm">
          Зараз: <Money value={oldPrice} size="sm" />
        </p>
        <p className="-mt-2 text-xs text-muted-foreground">
          Повна сума за об'єкт: робота й матеріали разом. Прибуток зміниться на ту саму різницю.
        </p>
        <AmountInput
          id="correct-price"
          label="Правильна загальна сума для клієнта"
          value={value}
          placeholder={kopecksToInput(oldPrice)}
          invalid={touched && Boolean(error)}
          onChange={(e) => setValue(e.target.value)}
        />
        {touched && error && (
          <p role="alert" className="-mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {newPrice !== null && !error && (
          <ImpactNote
            title="Фінальний прибуток стане"
            before={formatMoney(actualProfit)}
            after={<Money value={actualProfit + diff} tone="auto" size="sm" />}
          >
            <span className="flex justify-between gap-3">
              <span>Зміна прибутку</span>
              <Money value={diff} sign="always" tone="auto" size="sm" />
            </span>
          </ImpactNote>
        )}
      </FormSheet>

      <ConfirmDialog
        open={open && confirming}
        onOpenChange={(v) => !v && setConfirming(false)}
        title="Виправити загальну суму?"
        consequence={`фінальний прибуток об'єкта зміниться на ${formatSignedMoney(diff, 'always')}; ця різниця піде у прибуток ${month} як виправлення. Об'єкт лишається завершеним, повернення в роботу немає.`}
        confirmLabel="Так, виправити"
        cancelLabel="Назад"
        pending={correct.isPending}
        onConfirm={() =>
          newPrice !== null &&
          correct.mutate(
            { objectId: o.id, price: Number(toHryvnias(newPrice)) },
            {
              onSuccess: () => {
                toast.success('Загальну суму виправлено')
                close()
              },
              onError: (e) => toast.error(errorMessage(e)),
            },
          )
        }
      >
        <dl className="grid gap-1.5 rounded-xl bg-muted/70 p-3.5 text-sm">
          <div className="flex justify-between gap-3">
            <dt>Стара вартість</dt>
            <dd>
              <Money value={oldPrice} size="sm" className="font-normal" />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Нова вартість</dt>
            <dd>
              <Money value={newPrice ?? 0} size="sm" />
            </dd>
          </div>
          <div className="flex justify-between gap-3 border-t pt-1.5">
            <dt>Зміна прибутку</dt>
            <dd>
              <Money value={diff} sign="always" tone="auto" size="sm" />
            </dd>
          </div>
          <div className="flex justify-between gap-3 font-semibold">
            <dt>Фінальний прибуток стане</dt>
            <dd>
              <Money value={actualProfit + diff} tone="auto" size="sm" />
            </dd>
          </div>
        </dl>
      </ConfirmDialog>
    </>
  )
}
