import { DatabaseBackup, Download } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ProgressBar } from '@/components/shared/blocks'
import { PageHeader } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/errors'
import { formatCount, formatDate } from '@/lib/format'
import { useBackupState, useMarkBackupDone } from './api'
import {
  BACKUP_INTERVAL_DAYS,
  type BackupData,
  type BackupProgress,
  backupReminder,
  createBackup,
  downloadBlob,
} from './backup'

const PHOTOS = { one: 'фото', few: 'фото', many: 'фото' }

function progressText(p: BackupProgress): { value: number; text: string } {
  if (p.step === 'data') return { value: (p.done / p.total) * 0.2, text: 'Збираю записи…' }
  if (p.step === 'photos')
    return {
      value: 0.2 + (p.done / Math.max(p.total, 1)) * 0.75,
      text: `Фото ${p.done + 1} з ${p.total}`,
    }
  return { value: 0.97, text: 'Складаю файл…' }
}

const sizeText = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} КБ`
    : `${(bytes / 1024 / 1024).toLocaleString('uk-UA', { maximumFractionDigits: 1 })} МБ`

function lastBackupText(last: string | null): string {
  if (!last) return 'Копій ще не робили'
  const { days } = backupReminder(last, last)
  const when =
    days === 0
      ? 'сьогодні'
      : days === 1
        ? 'вчора'
        : formatCount(days ?? 0, { one: 'день', few: 'дні', many: 'днів' }) + ' тому'
  return `Остання копія сформована: ${formatDate(last.slice(0, 10))} (${when})`
}

/** «Налаштування → Резервна копія»: один ZIP з усіма записами й фото. */
export function BackupPage() {
  const state = useBackupState()
  const markDone = useMarkBackupDone()
  const [progress, setProgress] = useState<BackupProgress | null>(null)
  const [result, setResult] = useState<{ data: BackupData; size: number } | null>(null)

  const run = async () => {
    setResult(null)
    setProgress({ step: 'data', done: 0, total: 1 })
    // Дата копії записується лише після того, як ZIP сформовано й передано браузеру на
    // завантаження. Чи файл справді лишився на диску, браузер не повідомляє — це перевіряє людина.
    let backup: Awaited<ReturnType<typeof createBackup>>
    try {
      backup = await createBackup(setProgress)
      downloadBlob(backup.blob, backup.name)
    } catch (error) {
      setProgress(null)
      toast.error(`Копію не сформовано: ${errorMessage(error)}`)
      return
    }
    setProgress(null)
    setResult({ data: backup.data, size: backup.blob.size })
    try {
      await markDone.mutateAsync(backup.data.created_at)
      toast.success('Файл копії передано на завантаження')
    } catch (error) {
      toast.error(
        `Файл копії передано на завантаження, але дату копії не вдалося запам'ятати: ${errorMessage(error)}`,
      )
    }
  }

  const shown = progress ? progressText(progress) : null
  return (
    <div>
      <PageHeader title="Резервна копія" back={{ to: '/settings', label: 'Налаштування' }} />
      <div className="grid gap-4 rounded-xl border bg-card p-4 md:max-w-xl md:p-5">
        <p className="text-sm">
          Копія — один файл з усіма записами CRM і фото об'єктів. Робіть її раз на тиждень і
          зберігайте на комп'ютері або в хмарі: якщо з базою щось станеться, з цього файла все
          відновлять.
        </p>
        <p className="text-sm font-semibold">
          {state.isPending ? 'Завантаження…' : lastBackupText(state.data?.last_backup_at ?? null)}
        </p>

        {shown ? (
          <div className="grid gap-2" aria-live="polite">
            <ProgressBar value={shown.value} label="Копія даних" />
            <p className="text-sm text-muted-foreground">{shown.text}</p>
          </div>
        ) : (
          <Button size="lg" className="w-full md:w-auto" onClick={run}>
            <Download /> Завантажити копію
          </Button>
        )}

        {result && (
          <p className="flex gap-2 rounded-xl bg-info-soft p-3.5 text-[13px] text-info">
            <DatabaseBackup className="mt-px size-4 shrink-0" aria-hidden />
            <span>
              Сформовано файл {sizeText(result.size)} і передано браузеру на завантаження: клієнтів{' '}
              {result.data.counts.clients}, об'єктів {result.data.counts.objects}, товарів{' '}
              {result.data.counts.items}, {formatCount(result.data.photos.length, PHOTOS)}. CRM не
              бачить, чи файл справді збережено, — перевірте, що він є в «Завантаженнях», і
              перенесіть у надійне місце.
            </span>
          </p>
        )}

        <p className="text-[13px] text-muted-foreground">
          Коли фото багато, копію краще робити на комп'ютері: телефону може забракнути пам'яті.
          Нагадування з'явиться на Головній, якщо копії не було {BACKUP_INTERVAL_DAYS} днів.
        </p>
      </div>
    </div>
  )
}

/** Плашка на Головній: давно не робили копію. */
export function BackupReminder() {
  const state = useBackupState()
  if (!state.data) return null
  const { due, days } = backupReminder(state.data.last_backup_at, state.data.created_at)
  if (!due) return null
  return (
    <Link
      to="/settings/backup"
      className="flex items-center gap-3 rounded-xl bg-ochre-soft p-3.5 text-[13px] text-ochre-ink hover:underline"
    >
      <DatabaseBackup className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        {days === null
          ? 'Ще жодної копії даних. Зробіть першу — це хвилина.'
          : `Остання копія даних — ${formatCount(days, { one: 'день', few: 'дні', many: 'днів' })} тому. Час зробити нову.`}
      </span>
      <span className="shrink-0 font-semibold">Зробити ›</span>
    </Link>
  )
}
