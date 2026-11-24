import {
  Building2,
  CalendarDays,
  HandCoins,
  Package,
  Receipt,
  ShoppingCart,
  Truck,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Kpi, ListRow, ProgressBar, RowList, Section, StatusPill } from '@/components/shared/blocks'
import {
  AmountInput,
  ChipGroup,
  ConfirmDialog,
  FormSheet,
  ImpactNote,
} from '@/components/shared/form'
import { LayerBar, LayerLegend } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { parseMoney } from '@/lib/format'

/** Приклади (копійки) — не дані Макса. */
const PROFIT = { price: 10_000_000, materials: 2_145_000, expenses: 3_310_000 }
const LOSS = { price: 6_400_000, materials: 2_000_000, expenses: 4_630_000 }
const NO_PRICE = { price: null, materials: 420_000, expenses: 150_000 }

const CATEGORIES = [
  { value: 'transport', label: 'Транспорт / паливо' },
  { value: 'work', label: 'Робота' },
  { value: 'rent', label: 'Оренда' },
  { value: 'tools', label: 'Інструменти та дрібні матеріали' },
  { value: 'other', label: 'Інші витрати' },
] as const
type Cat = (typeof CATEGORIES)[number]['value']

const COLORS = [
  ['Камінь (фон)', 'bg-background border'],
  ['Картка', 'bg-card border'],
  ['Графіт', 'bg-foreground'],
  ['Вохра (акцент)', 'bg-ochre'],
  ['Вохра світла', 'bg-ochre-soft border'],
  ['Прибуток', 'bg-positive'],
  ['Збиток', 'bg-negative'],
  ['Шар: матеріали', 'bg-layer-materials'],
  ['Шар: витрати', 'bg-layer-expenses'],
  ['Шар: прибуток', 'bg-layer-profit'],
] as const

/** Службова сторінка-взірець усіх компонентів «Шари» (лише режим розробки). */
export function StyleGuide() {
  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Службова сторінка"
        title="Дизайн-система «Шари»"
        description="Усі спільні компоненти з прикладами. Цифри вигадані."
      />

      <Section title="Кольори">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {COLORS.map(([name, cls]) => (
            <div key={name} className="grid gap-1.5 text-xs">
              <span className={`h-10 rounded-lg ${cls}`} />
              {name}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Шрифти й суми">
        <div className="grid gap-2">
          <span className="eyebrow">Надзаголовок</span>
          <span className="font-display text-[28px] leading-tight font-semibold">
            Заголовок сторінки
          </span>
          <span>Основний текст Onest, 15–16 px, для форм і списків.</span>
          <div className="flex flex-wrap items-baseline gap-4">
            <Money value={4_545_000} size="xl" tone="auto" />
            <Money value={-230_000} size="lg" tone="auto" />
            <Money value={1_350_000} sign="always" tone="auto" />
            <Money value={-820_000} sign="auto" />
          </div>
        </div>
      </Section>

      <div className="grid gap-4 md:grid-cols-3">
        <Section title="Прибутковий об'єкт">
          <Money value={4_545_000} size="xl" tone="auto" />
          <LayerBar {...PROFIT} className="my-3" />
          <LayerLegend {...PROFIT} />
        </Section>
        <Section title="Збитковий об'єкт">
          <Money value={-230_000} size="xl" tone="auto" />
          <LayerBar {...LOSS} className="my-3" />
          <LayerLegend {...LOSS} />
          <p className="mt-2 text-xs text-muted-foreground">
            Риска — вартість робіт; червоне штрихування — на скільки витрати її перевищили.
          </p>
        </Section>
        <Section title="Без вартості робіт">
          <span className="text-sm font-semibold">Вкажіть вартість робіт</span>
          <LayerBar {...NO_PRICE} className="my-3" />
          <LayerLegend {...NO_PRICE} />
        </Section>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Цей місяць">
          <div className="grid grid-cols-2 gap-3">
            <Kpi
              className="col-span-2"
              label="Прибуток бізнесу"
              value={<Money value={3_865_000} size="xl" tone="auto" />}
              hint="▲ +12 % до жовтня"
            />
            <Kpi label="Надійшло грошей" value={<Money value={13_375_000} size="lg" />} />
            <Kpi label="Витрачено грошей" value={<Money value={6_120_000} size="lg" />} />
          </div>
        </Section>
        <Section title="Оплата">
          <div className="grid gap-2 text-sm">
            <div className="flex justify-between">
              <span>
                Клієнт заплатив <Money value={7_000_000} size="sm" />
              </span>
              <span className="text-muted-foreground">
                з <Money value={10_000_000} size="sm" className="font-normal" />
              </span>
            </div>
            <ProgressBar value={0.7} label="Оплачено 70 %" />
            <span>
              Залишилось отримати <Money value={3_000_000} size="sm" className="text-ochre-ink" />
            </span>
            <div className="flex flex-wrap gap-2 pt-1">
              <StatusPill tone="info">В роботі</StatusPill>
              <StatusPill>Замір</StatusPill>
              <StatusPill tone="positive">Завершено</StatusPill>
              <StatusPill tone="warning">Закінчується</StatusPill>
              <StatusPill tone="muted">Скасовано</StatusPill>
            </div>
          </div>
        </Section>
      </div>

      <Section title="Останні операції" flush link={{ to: '/dev/ui', label: 'Усі' }}>
        <div className="divide-y">
          <ListRow
            icon={Truck}
            title="Транспорт / паливо"
            subtitle="Витрата · вул. Шевченка 12 · сьогодні"
            trailing={<Money value={-150_000} />}
          />
          <ListRow
            icon={HandCoins}
            title="Оплата від клієнта"
            subtitle="вул. Франка 5 · сьогодні"
            trailing={<Money value={1_400_000} sign="always" tone="auto" />}
          />
          <ListRow
            icon={ShoppingCart}
            title="Продаж: штукатурка, 5 відер"
            subtitle="Іван Петренко · вчора"
            trailing={<Money value={375_000} sign="always" tone="auto" />}
          />
          <ListRow
            icon={Package}
            title="Закупівля: клей, 20 мішків"
            subtitle="по 410 грн · вчора"
            trailing={<Money value={-820_000} />}
          />
        </div>
      </Section>

      <div className="grid gap-4 md:grid-cols-2">
        <ExpenseFormDemo />
        <Section title="Кнопки й поля">
          <div className="grid gap-3">
            <div className="flex flex-wrap gap-2">
              <Button variant="accent">Додати</Button>
              <Button>Зберегти</Button>
              <Button variant="outline">Скасувати</Button>
              <Button variant="ghost">Ще</Button>
              <Button variant="destructive">Скасувати оплату</Button>
            </div>
            <Input placeholder="Поле 48 px, текст 16 px" aria-label="Приклад поля" />
            <ConfirmDemo />
          </div>
        </Section>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <EmptyState
          icon={Building2}
          title="Ще немає об'єктів"
          action={<Button variant="accent">Додати об'єкт</Button>}
        >
          Створіть перший об'єкт — достатньо клієнта й адреси.
        </EmptyState>
        <ErrorState message="Немає з'єднання з сервером. Перевірте інтернет." onRetry={() => {}} />
        <ListSkeleton rows={3} />
      </div>

      <RowList>
        <ListRow
          icon={CalendarDays}
          title="Рядок-посилання"
          subtitle="з шевроном"
          to="/dev/ui"
          chevron
        />
        <ListRow icon={Receipt} title="Неактивний рядок" subtitle="з'явиться пізніше" muted />
      </RowList>
    </div>
  )
}

function ExpenseFormDemo() {
  const [open, setOpen] = useState(false)
  const [cat, setCat] = useState<Cat | null>('transport')
  const [amount, setAmount] = useState('1 200')
  const kop = parseMoney(amount) ?? 0
  const profitBefore = PROFIT.price - PROFIT.materials - PROFIT.expenses
  const after = { ...PROFIT, expenses: PROFIT.expenses + kop }

  return (
    <Section title="Форма витрати (шторка / бічна панель)">
      <p className="mb-3 text-sm text-muted-foreground">
        Категорія → сума → зберегти. Сума — системна цифрова клавіатура телефона.
      </p>
      <Button variant="accent" onClick={() => setOpen(true)}>
        Відкрити форму
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="Нова витрата"
        footer={
          <>
            <Button variant="outline" size="lg" onClick={() => toast('Збережено, додайте ще')}>
              Зберегти й додати ще
            </Button>
            <Button
              size="lg"
              onClick={() => {
                setOpen(false)
                toast.success('Витрату збережено')
              }}
            >
              Зберегти витрату
            </Button>
          </>
        }
      >
        <ChipGroup
          label="Категорія"
          options={[...CATEGORIES]}
          value={cat}
          onChange={setCat}
          onAdd={() => toast('Тут відкриється «Своя категорія»')}
        />
        <AmountInput
          id="demo-amount"
          label="Сума"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          invalid={amount !== '' && parseMoney(amount) === null}
        />
        <div className="flex min-h-12 items-center gap-3 rounded-lg border px-3.5 text-sm">
          <span className="w-16 text-muted-foreground">Об'єкт</span>
          <b className="flex-1">вул. Шевченка 12</b>
        </div>
        <div className="flex min-h-12 items-center gap-3 rounded-lg border px-3.5 text-sm">
          <span className="w-16 text-muted-foreground">Дата</span>
          <b className="flex-1">Сьогодні</b>
        </div>
        <ImpactNote
          title="Прибуток об'єкта після збереження"
          before={<Money value={profitBefore} size="sm" className="font-normal" />}
          after={<Money value={profitBefore - kop} size="sm" tone="auto" />}
        >
          <LayerBar {...after} size="sm" />
        </ImpactNote>
      </FormSheet>
    </Section>
  )
}

function ConfirmDemo() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Показати підтвердження
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Скасувати витрату «Пальне на виїзд» · 1 500 грн?"
        consequence="витрати об'єкта «вул. Шевченка 12» зменшаться на 1 500 грн. Запис залишиться в історії як «скасовано»."
        confirmLabel="Скасувати витрату"
        destructive
        onConfirm={() => {
          setOpen(false)
          toast.success('Витрату скасовано')
        }}
      />
    </>
  )
}
