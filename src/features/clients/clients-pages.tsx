import { Archive, ArchiveRestore, Building2, Pencil, Phone, Plus, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { ListRow, RowList, Section, StatusPill } from '@/components/shared/blocks'
import { SearchField, Segmented } from '@/components/shared/fields'
import { Money } from '@/components/shared/money'
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { backState, useBack } from '@/lib/back'
import { phoneKey } from '@/lib/calc/dedup'
import { errorMessage } from '@/lib/errors'
import { toKopecks } from '@/lib/money'
import { ObjectFormSheet } from '../objects/object-form'
import { objectState, useObjectSummaries } from '../objects/api'
import { useClient, useClients, useSetClientArchived } from './api'
import { ClientFormSheet } from './client-form'
import { saleTotals, useClientSales } from '../sales/api'
import { ClientSalesSection } from '../sales/sales-section'

type Filter = 'active' | 'with_objects' | 'archived'

export function ClientsPage() {
  const clients = useClients()
  const objects = useObjectSummaries()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('active')
  const [creating, setCreating] = useState(false)

  const activeObjectsByClient = useMemo(() => {
    const map = new Map<string, number>()
    for (const o of objects.data ?? []) {
      if (o.client_id && objectState(o) === 'active')
        map.set(o.client_id, (map.get(o.client_id) ?? 0) + 1)
    }
    return map
  }, [objects.data])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    const qPhone = phoneKey(q) || q.replace(/\D/g, '')
    return (clients.data ?? []).filter((c) => {
      if (filter === 'archived' ? !c.archived_at : c.archived_at) return false
      if (filter === 'with_objects' && !activeObjectsByClient.get(c.id)) return false
      if (!q) return true
      const digits = `${c.phone}${c.phone_extra}`.replace(/\D/g, '')
      return c.name.toLowerCase().includes(q) || (qPhone.length >= 3 && digits.includes(qPhone))
    })
  }, [clients.data, query, filter, activeObjectsByClient])

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Клієнти"
        actions={
          <Button variant="accent" onClick={() => setCreating(true)}>
            <Plus /> Клієнт
          </Button>
        }
      />
      <SearchField
        label="Пошук клієнтів"
        placeholder="Ім'я або телефон"
        value={query}
        onChange={setQuery}
      />
      <Segmented
        label="Фільтр клієнтів"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'active', label: 'Активні' },
          { value: 'with_objects', label: "З активними об'єктами" },
          { value: 'archived', label: 'Архів' },
        ]}
      />
      {clients.isPending && <ListSkeleton />}
      {clients.isError && (
        <ErrorState message={errorMessage(clients.error)} onRetry={() => void clients.refetch()} />
      )}
      {clients.isSuccess &&
        (list.length > 0 ? (
          <RowList>
            {list.map((c) => {
              const active = activeObjectsByClient.get(c.id) ?? 0
              return (
                <ListRow
                  key={c.id}
                  to={`/clients/${c.id}`}
                  state={backState('Клієнти')}
                  title={c.name}
                  subtitle={
                    [c.phone, active ? `об'єктів у роботі: ${active}` : '']
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  chevron
                />
              )
            })}
          </RowList>
        ) : (
          <EmptyState
            icon={Users}
            title={query || filter !== 'active' ? 'Нікого не знайдено' : 'Ще немає клієнтів'}
            action={
              !query &&
              filter === 'active' && (
                <Button variant="accent" onClick={() => setCreating(true)}>
                  <Plus /> Додати клієнта
                </Button>
              )
            }
          >
            {!query &&
              filter === 'active' &&
              'Достатньо імені — телефон і адресу можна додати пізніше.'}
          </EmptyState>
        ))}
      <ClientFormSheet
        open={creating}
        onOpenChange={setCreating}
        onSaved={(id) => void navigate(`/clients/${id}`)}
      />
    </div>
  )
}

export function ClientPage() {
  const { id } = useParams()
  const client = useClient(id)
  const objects = useObjectSummaries()
  const archive = useSetClientArchived()
  const [editing, setEditing] = useState(false)
  const [addingObject, setAddingObject] = useState(false)
  const navigate = useNavigate()
  const back = useBack({ to: '/clients', label: 'Клієнти' })

  const own = useMemo(
    () => (objects.data ?? []).filter((o) => o.client_id === id),
    [objects.data, id],
  )
  const clientSales = useClientSales(id)
  const salesReceived = (clientSales.data ?? [])
    .filter((s) => !s.cancelled_at)
    .reduce((sum, s) => sum + saleTotals(s).received, 0)
  const totals = useMemo(
    () =>
      own.reduce(
        (acc, o) => ({
          work: acc.work + toKopecks(o.total_price),
          paid: acc.paid + toKopecks(o.paid),
        }),
        { work: 0, paid: 0 },
      ),
    [own],
  )

  if (client.isPending) return <ListSkeleton rows={3} />
  if (client.isError)
    return <ErrorState message={errorMessage(client.error)} onRetry={() => void client.refetch()} />
  const c = client.data
  if (!c) {
    return (
      <EmptyState
        icon={Users}
        title="Клієнта не знайдено"
        action={<Button onClick={() => void navigate('/clients')}>До списку</Button>}
      />
    )
  }

  const toggleArchive = () =>
    archive.mutate(
      { id: c.id, archived: !c.archived_at },
      {
        onSuccess: () =>
          toast.success(
            c.archived_at ? 'Клієнта повернуто з архіву' : 'Клієнта перенесено в архів',
          ),
        onError: (e) => toast.error(errorMessage(e)),
      },
    )

  return (
    <div className="grid gap-4">
      <PageHeader
        title={c.name}
        eyebrow={c.archived_at ? 'Клієнт · в архіві' : 'Клієнт'}
        back={back}
        actions={
          <Button
            variant="outline"
            size="icon"
            aria-label="Змінити клієнта"
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </Button>
        }
      />

      {(c.phone || c.phone_extra) && (
        <div className="flex flex-wrap gap-2">
          {[c.phone, c.phone_extra].filter(Boolean).map((p) => (
            <Button key={p} asChild variant="outline" size="lg">
              <a href={`tel:${p.replace(/[^\d+]/g, '')}`}>
                <Phone /> <span className="num">{p}</span>
              </a>
            </Button>
          ))}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-[1fr_320px] md:items-start">
        <Section
          title="Об'єкти"
          flush
          trailing={
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setAddingObject(true)}
              disabled={Boolean(c.archived_at)}
            >
              <Plus /> Об'єкт
            </Button>
          }
        >
          {own.length > 0 ? (
            <div className="divide-y">
              {own.map((o) => (
                <ListRow
                  key={o.id}
                  to={`/objects/${o.id}`}
                  state={backState(c.name)}
                  icon={Building2}
                  title={o.address}
                  subtitle={o.status_name ?? undefined}
                  trailing={
                    o.left_to_pay !== null && toKopecks(o.left_to_pay) > 0 ? (
                      <span className="grid text-right text-xs text-muted-foreground">
                        залишилось
                        <Money
                          value={toKopecks(o.left_to_pay)}
                          size="sm"
                          className="text-ochre-ink"
                        />
                      </span>
                    ) : objectState(o) === 'archived' ? (
                      <StatusPill tone="muted">Архів</StatusPill>
                    ) : undefined
                  }
                  chevron
                />
              ))}
            </div>
          ) : (
            <p className="px-4 pb-4 text-sm text-muted-foreground">Об'єктів ще немає.</p>
          )}
        </Section>

        <div className="grid gap-4">
          <Section title="Разом">
            <dl className="grid gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt>Загальна сума для клієнта</dt>
                <dd>
                  <Money value={totals.work} size="sm" />
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Отримано оплат</dt>
                <dd>
                  <Money value={totals.paid} size="sm" />
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Отримано за продажі</dt>
                <dd>
                  <Money value={salesReceived} size="sm" />
                </dd>
              </div>
            </dl>
          </Section>
          <ClientSalesSection clientId={c.id} />
          {(c.address || c.notes) && (
            <Section title="Дані">
              <dl className="grid gap-2 text-sm">
                {c.address && (
                  <div>
                    <dt className="text-muted-foreground">Адреса</dt>
                    <dd>{c.address}</dd>
                  </div>
                )}
                {c.notes && (
                  <div>
                    <dt className="text-muted-foreground">Нотатки</dt>
                    <dd className="whitespace-pre-line">{c.notes}</dd>
                  </div>
                )}
              </dl>
            </Section>
          )}
          <Button variant="outline" size="lg" onClick={toggleArchive} disabled={archive.isPending}>
            {c.archived_at ? <ArchiveRestore /> : <Archive />}
            {c.archived_at ? 'Повернути з архіву' : 'В архів'}
          </Button>
        </div>
      </div>

      <ClientFormSheet open={editing} onOpenChange={setEditing} client={c} />
      <ObjectFormSheet
        open={addingObject}
        onOpenChange={setAddingObject}
        clientId={c.id}
        onSaved={(oid) => void navigate(`/objects/${oid}`)}
      />
    </div>
  )
}
