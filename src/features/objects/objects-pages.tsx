import {
  Archive,
  ArchiveRestore,
  Building2,
  CheckCircle2,
  HandCoins,
  Package,
  Pencil,
  Phone,
  Plus,
  Receipt,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { ListRow, ProgressBar, RowList, Section, StatusPill } from '@/components/shared/blocks'
import { SearchField, Segmented } from '@/components/shared/fields'
import { LayerBar, LayerLegend } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useClient } from '../clients/api'
import { ExpenseFormSheet } from '../expenses/expense-form'
import { ObjectExpensesSection } from '../expenses/expenses-section'
import { ObjectMaterialsSection } from '../stock/object-materials'
import { useObjectUsages } from '../stock/api'
import { UsageFormSheet } from '../stock/usage-form'
import { PaymentsSection } from '../payments/payments-section'
import { PaymentFormSheet } from '../payments/payment-form'
import { PhotosSection } from '../photos/photos-section'
import { useDictionary } from '../settings/api'
import {
  type ObjectState,
  type ObjectSummary,
  objectState,
  useObject,
  useObjectSummaries,
  useSetObjectArchived,
} from './api'
import { CompleteObjectDialog, CorrectionsSection, FinalResultSection } from './completion'
import { ObjectFormSheet } from './object-form'

/** «Залишилось отримати» / «Переплата» / «Оплачено» для рядка списку. */
function PaymentBadge({ o }: { o: Pick<ObjectSummary, 'price' | 'left_to_pay'> }) {
  if (o.price === null || o.left_to_pay === null) return null
  const left = toKopecks(o.left_to_pay)
  if (left > 0) {
    return (
      <span className="grid text-right text-xs text-muted-foreground">
        залишилось
        <Money value={left} size="sm" className="text-ochre-ink" />
      </span>
    )
  }
  return left < 0 ? (
    <StatusPill tone="warning">Переплата</StatusPill>
  ) : (
    <StatusPill tone="positive">Оплачено</StatusPill>
  )
}

export function ObjectsPage() {
  const objects = useObjectSummaries()
  const statuses = useDictionary('object_statuses')
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [state, setState] = useState<ObjectState>('active')
  const [status, setStatus] = useState('all')
  const [creating, setCreating] = useState(false)

  const all = useMemo(() => objects.data ?? [], [objects.data])
  const counts = useMemo(() => {
    const c = { active: 0, completed: 0, archived: 0 }
    for (const o of all) c[objectState(o)] += 1
    return c
  }, [all])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((o) => {
      if (objectState(o) !== state) return false
      if (status !== 'all' && o.status_id !== status) return false
      if (!q) return true
      return [o.address, o.name, o.client_name].some((s) => (s ?? '').toLowerCase().includes(q))
    })
  }, [all, query, state, status])

  const statusOptions = [
    { value: 'all', label: 'Усі статуси' },
    ...(statuses.data ?? [])
      .filter((s) => !s.is_hidden)
      .map((s) => ({ value: s.id, label: s.name })),
  ]

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Об'єкти"
        actions={
          <Button variant="accent" onClick={() => setCreating(true)}>
            <Plus /> Об'єкт
          </Button>
        }
      />
      <SearchField
        label="Пошук об'єктів"
        placeholder="Адреса або клієнт"
        value={query}
        onChange={setQuery}
      />
      <Segmented
        label="Стан об'єктів"
        value={state}
        onChange={setState}
        options={[
          { value: 'active', label: 'Активні', count: counts.active },
          { value: 'completed', label: 'Завершені', count: counts.completed },
          { value: 'archived', label: 'Архів', count: counts.archived },
        ]}
      />
      {state === 'active' && statusOptions.length > 2 && (
        <Segmented label="Статус" value={status} onChange={setStatus} options={statusOptions} />
      )}

      {objects.isPending && <ListSkeleton />}
      {objects.isError && (
        <ErrorState message={errorMessage(objects.error)} onRetry={() => void objects.refetch()} />
      )}
      {objects.isSuccess &&
        (list.length > 0 ? (
          <RowList>
            {list.map((o) => (
              <ListRow
                key={o.id}
                to={`/objects/${o.id}`}
                icon={Building2}
                title={o.address}
                subtitle={[o.client_name, o.status_name].filter(Boolean).join(' · ')}
                trailing={<PaymentBadge o={o} />}
                chevron
              />
            ))}
          </RowList>
        ) : (
          <EmptyState
            icon={Building2}
            title={
              query || state !== 'active' || status !== 'all'
                ? 'Нічого не знайдено'
                : "Ще немає об'єктів"
            }
            action={
              !query &&
              state === 'active' && (
                <Button variant="accent" onClick={() => setCreating(true)}>
                  <Plus /> Додати об'єкт
                </Button>
              )
            }
          >
            {!query &&
              state === 'active' &&
              'Достатньо клієнта й адреси — решту можна додати пізніше.'}
          </EmptyState>
        ))}
      <ObjectFormSheet
        open={creating}
        onOpenChange={setCreating}
        onSaved={(id) => void navigate(`/objects/${id}`)}
      />
    </div>
  )
}

type Tab = 'overview' | 'estimate' | 'materials' | 'expenses' | 'payments' | 'photos'
const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Огляд' },
  { value: 'estimate', label: 'Кошторис' },
  { value: 'materials', label: 'Матеріали' },
  { value: 'expenses', label: 'Витрати' },
  { value: 'payments', label: 'Оплати' },
  { value: 'photos', label: 'Фото' },
]
const LATER: Partial<Record<Tab, { stage: number; text: string }>> = {
  estimate: { stage: 7, text: 'Кошторис для клієнта, план витрат і порівняння план / факт.' },
}

export function ObjectPage() {
  const { id } = useParams()
  const object = useObject(id)
  const summaries = useObjectSummaries()
  const client = useClient(object.data?.client_id)
  const archive = useSetObjectArchived()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState(false)
  const [paying, setPaying] = useState(false)
  const [spending, setSpending] = useState(false)
  const [using, setUsing] = useState(false)
  const [completing, setCompleting] = useState(false)
  const usages = useObjectUsages(id)
  const navigate = useNavigate()

  const tab = (TABS.find((t) => t.value === params.get('tab'))?.value ?? 'overview') as Tab
  const summary = summaries.data?.find((s) => s.id === id)

  if (object.isPending) return <ListSkeleton rows={3} />
  if (object.isError)
    return <ErrorState message={errorMessage(object.error)} onRetry={() => void object.refetch()} />
  const o = object.data
  if (!o) {
    return (
      <EmptyState
        icon={Building2}
        title="Об'єкт не знайдено"
        action={<Button onClick={() => void navigate('/objects')}>До списку</Button>}
      />
    )
  }

  const archived = Boolean(o.archived_at)
  const price = o.price === null ? null : toKopecks(o.price)
  const paid = toKopecks(summary?.paid ?? 0)
  const cost = toKopecks(summary?.cost_total ?? 0)
  const expenses = toKopecks(summary?.expenses_total ?? 0)
  const materials = cost - expenses
  const completed = Boolean(o.completed_at)
  const locked = archived || completed
  const materialsCount = (usages.data ?? []).filter((u) => !u.cancelled_at).length
  const c = client.data

  const toggleArchive = () =>
    archive.mutate(
      { id: o.id, archived: !archived },
      {
        onSuccess: () =>
          toast.success(archived ? "Об'єкт повернуто з архіву" : "Об'єкт перенесено в архів"),
        onError: (e) => toast.error(errorMessage(e)),
      },
    )

  return (
    <div className="grid gap-4">
      <PageHeader
        title={o.address}
        eyebrow={["Об'єкт", summary?.status_name, archived ? 'в архіві' : '']
          .filter(Boolean)
          .join(' · ')}
        back={{ to: '/objects', label: "Об'єкти" }}
        actions={
          <Button
            variant="outline"
            size="icon"
            aria-label="Змінити об'єкт"
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </Button>
        }
      />
      {c && (
        <div className="-mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <Link
            to={`/clients/${c.id}`}
            className="inline-flex min-h-11 items-center font-semibold underline-offset-2 hover:underline"
          >
            {c.name}
          </Link>
          {o.facade_area_m2 !== null && (
            <span className="text-muted-foreground">
              {String(o.facade_area_m2).replace('.', ',')} м²
            </span>
          )}
          {o.start_date && (
            <span className="text-muted-foreground">з {formatDate(o.start_date)}</span>
          )}
          {c.phone && (
            <Button asChild variant="outline" size="sm" className="ml-auto">
              <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>
                <Phone /> Подзвонити
              </a>
            </Button>
          )}
        </div>
      )}

      <Segmented
        label="Розділи об'єкта"
        value={tab}
        onChange={(t) => setParams(t === 'overview' ? {} : { tab: t }, { replace: true })}
        options={TABS}
      />

      {tab === 'overview' && (
        <div className="grid gap-4 md:grid-cols-2 md:items-start">
          <div className="grid gap-4">
            {completed ? (
              <FinalResultSection
                o={o}
                onShowCorrections={() =>
                  document
                    .getElementById('object-corrections')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
              />
            ) : (
              <Section title="Очікуваний прибуток">
                {price === null ? (
                  <div className="grid gap-2">
                    <span className="font-semibold">Вкажіть вартість робіт</span>
                    <Button variant="outline" className="w-fit" onClick={() => setEditing(true)}>
                      <Pencil /> Вказати вартість
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-1">
                    <Money
                      value={price - cost}
                      size="xl"
                      tone="auto"
                      className="whitespace-normal!"
                    />
                    <span className="text-sm text-muted-foreground">
                      з вартості робіт <Money value={price} size="sm" className="text-foreground" />
                    </span>
                  </div>
                )}
                <LayerBar
                  price={price}
                  materials={materials}
                  expenses={expenses}
                  className="my-3"
                />
                <LayerLegend price={price} materials={materials} expenses={expenses} />
              </Section>
            )}
            <Section title="Оплата">
              <dl className="grid gap-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt>Клієнт заплатив</dt>
                  <dd>
                    <Money value={paid} size="sm" />
                  </dd>
                </div>
                {price !== null && (
                  <>
                    <ProgressBar
                      value={price > 0 ? paid / price : 0}
                      label={`Оплачено ${price > 0 ? Math.round((paid / price) * 100) : 0} %`}
                    />
                    <div className="flex justify-between gap-3">
                      <dt>{paid > price ? 'Переплата' : 'Залишилось отримати'}</dt>
                      <dd>
                        <Money
                          value={Math.abs(price - paid)}
                          size="sm"
                          className={paid !== price ? 'text-ochre-ink' : ''}
                        />
                      </dd>
                    </div>
                  </>
                )}
              </dl>
            </Section>
          </div>
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" onClick={() => setPaying(true)} disabled={archived}>
                <HandCoins /> Оплата
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => setSpending(true)}
                disabled={locked}
              >
                <Receipt /> Витрата
              </Button>
              <Button size="lg" variant="outline" onClick={() => setUsing(true)} disabled={locked}>
                <Package /> Матеріали
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => setCompleting(true)}
                disabled={locked || price === null}
              >
                <CheckCircle2 /> {completed ? 'Завершено' : 'Завершити'}
              </Button>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              {archived
                ? "Об'єкт в архіві: нових оплат і витрат немає."
                : completed
                  ? "Об'єкт завершено: можна змінити лише суму витрати чи кількість матеріалу або скасувати їх — різниця піде у виправлення поточного місяця."
                  : price === null
                    ? "Щоб завершити об'єкт, вкажіть вартість робіт."
                    : 'Завершення фіксує фінальний прибуток назавжди.'}
            </p>
            {completed && (
              <div id="object-corrections" className="scroll-mt-20">
                <CorrectionsSection o={o} />
              </div>
            )}
            {o.work_notes && (
              <Section title="Про роботи">
                <p className="text-sm whitespace-pre-line">{o.work_notes}</p>
              </Section>
            )}
            <Button
              variant="outline"
              size="lg"
              onClick={toggleArchive}
              disabled={archive.isPending}
            >
              {archived ? <ArchiveRestore /> : <Archive />}
              {archived ? 'Повернути з архіву' : 'В архів'}
            </Button>
          </div>
        </div>
      )}

      {tab === 'materials' && (
        <ObjectMaterialsSection objectId={o.id} objectAddress={o.address} disabled={locked} />
      )}
      {tab === 'expenses' && <ObjectExpensesSection objectId={o.id} disabled={locked} />}
      {tab === 'payments' && <PaymentsSection objectId={o.id} disabled={archived} />}
      {tab === 'photos' && <PhotosSection objectId={o.id} />}
      {LATER[tab] && (
        <EmptyState title={`З'явиться на етапі ${LATER[tab]?.stage}`}>
          {LATER[tab]?.text}
        </EmptyState>
      )}

      <ObjectFormSheet open={editing} onOpenChange={setEditing} object={o} />
      <PaymentFormSheet open={paying} onOpenChange={setPaying} objectId={o.id} />
      <ExpenseFormSheet open={spending} onOpenChange={setSpending} objectId={o.id} />
      <UsageFormSheet open={using} onOpenChange={setUsing} objectId={o.id} />
      <CompleteObjectDialog
        open={completing}
        onOpenChange={setCompleting}
        o={o}
        summary={summary}
        materialsCount={materialsCount}
        onAddMaterials={() => {
          setCompleting(false)
          setUsing(true)
        }}
      />
    </div>
  )
}
