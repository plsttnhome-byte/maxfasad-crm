import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// дата копії має записуватись лише після сформованого ZIP і запуску завантаження
const createBackup = vi.fn()
const downloadBlob = vi.fn()
const mark = vi.fn()
const toastError = vi.fn()
const toastSuccess = vi.fn()

vi.mock('./backup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backup')>()),
  createBackup: (...a: unknown[]) => createBackup(...a),
  downloadBlob: (...a: unknown[]) => downloadBlob(...a),
}))
vi.mock('./api', () => ({
  useBackupState: () => ({
    isPending: false,
    data: { last_backup_at: null, created_at: '2026-01-01T00:00:00Z' },
  }),
  useMarkBackupDone: () => ({ mutateAsync: (at: string) => mark(at) }),
}))
vi.mock('sonner', () => ({
  toast: { error: (m: string) => toastError(m), success: (m: string) => toastSuccess(m) },
}))

const { BackupPage } = await import('./backup-page')

const backup = {
  blob: new Blob(['zip']),
  name: 'maxfasad-копія-2026-12-11.zip',
  data: {
    created_at: '2026-12-11T20:00:00.000Z',
    counts: { clients: 13, objects: 31, items: 18 },
    photos: [{}, {}],
  },
}

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <BackupPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Завантажити копію/ }))
}

describe('BackupPage: дата копії', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('помилка під час формування ZIP — дата не змінюється, файла немає', async () => {
    createBackup.mockRejectedValue(new Error('Не вдалося завантажити фото 2 з 2'))
    show()
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(toastError.mock.calls[0]?.[0]).toMatch(
      /Копію не сформовано: Не вдалося завантажити фото/,
    )
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(mark).not.toHaveBeenCalled()
  })

  it('ZIP сформовано — завантаження запущено, потім записано дату копії', async () => {
    createBackup.mockResolvedValue(backup)
    mark.mockResolvedValue(undefined)
    show()
    await waitFor(() => expect(mark).toHaveBeenCalledWith('2026-12-11T20:00:00.000Z'))
    expect(downloadBlob).toHaveBeenCalledWith(backup.blob, backup.name)
    expect(downloadBlob.mock.invocationCallOrder[0]).toBeLessThan(
      mark.mock.invocationCallOrder[0] ?? 0,
    )
    expect(toastSuccess).toHaveBeenCalledWith('Файл копії передано на завантаження')
    // не обіцяє, що файл уже на диску
    expect(screen.getByText(/CRM не бачить, чи файл справді\s+збережено/)).toBeInTheDocument()
  })

  it('файл віддано, а дату не записано — про це сказано прямо', async () => {
    createBackup.mockResolvedValue(backup)
    mark.mockRejectedValue(new Error('Немає доступу до цієї дії.'))
    show()
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(toastError.mock.calls[0]?.[0]).toMatch(
      /передано на завантаження, але дату копії не вдалося/,
    )
    expect(toastSuccess).not.toHaveBeenCalled()
  })
})
