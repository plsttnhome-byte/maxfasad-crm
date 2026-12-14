import {
  Archive,
  ArchiveRestore,
  Building2,
  CheckCircle2,
  ChevronRight,
  Pencil,
  Plus,
  UserRound,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { ListRow, ProgressBar, RowList, Section, StatusPill } from '@/components/shared/blocks'
import { SearchField, Segmented } from '@/components/shared/fields'
import { LayerBar } from '@/components/shared/layer-bar'
import { Money } from '@/components/shared/money'
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { objectMoneyFromSummary } from '@/lib/calc/markup'
import { errorMessage } from '@/lib/errors'
import { backState, useBack } from '@/lib/back'
import { formatDate } from '@/lib/format'
import { toKopecks } from '@/lib/money'
import { useClient } from '../clients/api'
import { useObjectUsages } from '../stock/api'
import { UsageFormSheet } from '../stock/usage-form'
import { PaymentsSection } from '../payments/payments-section'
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
import { MarginBadge, ObjectMoneyList } from './cost-breakdown'
import { CostsTab } from './costs-tab'
import { ObjectFormSheet } from './object-form'
import { rowsFromUsages } from './markup-way-calc'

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
      // фільтр — лише для активних: системне «Завершено» тут не потрібне
      .filter((s) => !s.is_hidden && !s.is_completed)
      .map((s) => ({ value: s.id, label: s.name })),
  ]

  // статус у рядку — лише там, де він щось розрізняє: в архіві (є й завершені, й незавершені) та
  // в активних, коли робочих статусів кілька; у «Завершених» він завжди «Завершено»
  const showStatus = state === 'archived' || (state === 'active' && statusOptions.length > 2)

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
                state={backState("Об'єкти")}
                icon={Building2}
                iconDesktopOnly
                title={o.address}
                subtitle={[o.client_name, showStatus && o.status_name].filter(Boolean).join(' · ')}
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

type Tab = 'overview' | 'expenses' | 'payments' | 'photos'
const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Огляд' },
  { value: 'expenses', label: 'Витрати' },
  { value: 'payments', label: 'Оплати' },
  { value: 'photos', label: 'Фото' },
]
/** Старі посилання: «Кошторис» прибрано з інтерфейсу (дані лишились), «Матеріали» — у «Витратах». */
function resolveTab(raw: string | null): Tab {
  if (raw === 'materials') return 'expenses'
  return TABS.find((t) => t.value === raw)?.value ?? 'overview'
}

export function ObjectPage() {
  const { id } = useParams()
  const object = useObject(id)
  const summaries = useObjectSummaries()
  const client = useClient(object.data?.client_id ?? undefined)
  const archive = useSetObjectArchived()
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState(false)
  const [using, setUsing] = useState(false)
  const [completing, setCompleting] = useState(false)
  const usages = useObjectUsages(id)
  const navigate = useNavigate()
  const back = useBack({ to: '/objects', label: "Об'єкти" })

  const tab = resolveTab(params.get('tab'))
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
  // одна система (міграція 20261215150000): price — загальна сума для клієнта, матеріали її не змінюють;
  // заробіток на матеріалах (рахує база, v_object_summary) — частина прибутку, лише для показу
  const money = objectMoneyFromSummary({
    total: price,
    materials,
    expenses,
    earnings: toKopecks(summary?.markup_amount ?? 0),
  })
  const total = price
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
        back={back}
        inlineActions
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
      {/* компактна шапка: стан і дані об'єкта → клієнт, потім вкладки */}
      <div className="-mt-6 grid gap-2 md:-mt-7">
        {/* статус · площа · початок робіт — одним компактним рядком */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
          {summary?.status_name && (
            <StatusPill tone={completed ? 'positive' : 'neutral'}>{summary.status_name}</StatusPill>
          )}
          {archived && <StatusPill tone="warning">В архіві</StatusPill>}
          {o.facade_area_m2 !== null && (
            <span>{String(o.facade_area_m2).replace('.', ',')} м²</span>
          )}
          {o.start_date && <span>з {formatDate(o.start_date)}</span>}
        </div>

        {/* клієнт: уся смуга веде в картку клієнта — там телефони з дзвінком */}
        {c ? (
          <Link
            to={`/clients/${c.id}`}
            state={backState(o.address)}
            className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border bg-card px-3 py-1.5 transition-colors hover:bg-muted/60"
          >
            <UserRound aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
            <span className="line-clamp-2 min-w-0 flex-1 text-[15px] leading-snug font-semibold break-words">
              {c.name}
            </span>
            <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
          </Link>
        ) : (
          <div className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border bg-card py-1 pr-1 pl-3">
            <UserRound aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 text-sm text-muted-foreground">Без клієнта</span>
            {!archived && (
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() => setEditing(true)}
              >
                <Plus /> Клієнт
              </Button>
            )}
          </div>
        )}
      </div>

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
                {money.total === null || money.profit === null ? (
                  <p className="text-sm text-muted-foreground">
                    Вкажіть загальну суму для клієнта — і тут буде видно очікуваний прибуток.
                  </p>
                ) : (
                  <div className="grid gap-1 pt-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Money
                        value={money.profit}
                        size="xl"
                        tone="auto"
                        className="whitespace-normal!"
                      />
                      <MarginBadge profit={money.profit} price={money.total} />
                    </div>
                  </div>
                )}
                <LayerBar
                  price={money.total}
                  materials={materials}
                  expenses={expenses}
                  className="my-4"
                />
                <ObjectMoneyList
                  objectId={o.id}
                  price={money.total}
                  materials={materials}
                  expenses={expenses}
                  profit={money.profit}
                  profitLabel="Очікуваний прибуток"
                  onEditPrice={archived ? undefined : () => setEditing(true)}
                  showProfit={false}
                  earnings={
                    materialsCount === 0
                      ? null
                      : {
                          amount: money.earnings,
                          materialsPrice: money.materialsPrice,
                          materialsBase: materials,
                          workShare: money.workShare,
                          rows: rowsFromUsages(usages.data ?? []),
                        }
                  }
                />
              </Section>
            )}
            {!locked && (
              <div className="grid justify-items-start gap-1.5">
                {/* другорядна дія: компактна, контурна; завершення — лише після підтвердження */}
                <Button
                  variant="outline"
                  disabled={price === null}
                  aria-describedby="complete-hint"
                  onClick={() => setCompleting(true)}
                >
                  <CheckCircle2 /> Завершити об'єкт
                </Button>
                <p id="complete-hint" className="text-xs text-muted-foreground">
                  {price === null
                    ? "Щоб завершити об'єкт, вкажіть загальну суму для клієнта."
                    : 'Завершення фіксує результат; далі — лише виправлення з історією, без повернення в роботу.'}
                </p>
              </div>
            )}
            <Section title="Оплата">
              <dl className="grid gap-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt>Клієнт заплатив</dt>
                  <dd>
                    <Money value={paid} size="sm" />
                  </dd>
                </div>
                {total !== null && (
                  <>
                    <ProgressBar
                      value={total > 0 ? paid / total : 0}
                      label={`Оплачено ${total > 0 ? Math.round((paid / total) * 100) : 0} %`}
                    />
                    <div className="flex justify-between gap-3">
                      <dt>{paid > total ? 'Переплата' : 'Залишилось отримати'}</dt>
                      <dd>
                        <Money
                          value={Math.abs(total - paid)}
                          size="sm"
                          className={paid !== total ? 'text-ochre-ink' : ''}
                        />
                      </dd>
                    </div>
                  </>
                )}
              </dl>
            </Section>
          </div>
          <div className="grid gap-4">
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

      {tab === 'expenses' && <CostsTab o={o} summary={summary} />}
      {tab === 'payments' && <PaymentsSection objectId={o.id} disabled={archived} />}
      {tab === 'photos' && <PhotosSection objectId={o.id} />}

      <ObjectFormSheet open={editing} onOpenChange={setEditing} object={o} />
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
