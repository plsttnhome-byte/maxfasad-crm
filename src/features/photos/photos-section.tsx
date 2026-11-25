import { Camera, ImageOff, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Section } from '@/components/shared/blocks'
import { FormField, NativeSelect } from '@/components/shared/fields'
import { ConfirmDialog } from '@/components/shared/form'
import { ListSkeleton } from '@/components/shared/page'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/errors'
import {
  type Photo,
  type PhotoStage,
  STAGES,
  useDeletePhoto,
  usePhotos,
  useUpdatePhoto,
  useUploadPhotos,
} from './api'

/** Фото об'єкта: три групи, камера або галерея, перегляд, підпис, видалення з підтвердженням. */
export function PhotosSection({ objectId }: { objectId: string }) {
  const photos = usePhotos(objectId)
  const upload = useUploadPhotos(objectId)
  const [opened, setOpened] = useState<Photo | null>(null)

  const onFiles = (stage: PhotoStage, list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (files.length === 0) return
    const id = toast.loading(`Завантажую фото: ${files.length}`)
    upload.mutate(
      { files, stage },
      {
        onSuccess: ({ uploaded, failed }) => {
          toast.dismiss(id)
          if (uploaded) toast.success(uploaded === 1 ? 'Фото додано' : `Додано фото: ${uploaded}`)
          failed.forEach((m) => toast.error(m))
        },
        onError: (e) => {
          toast.dismiss(id)
          toast.error(errorMessage(e))
        },
      },
    )
  }

  return (
    <div className="grid gap-4">
      {photos.isPending && <ListSkeleton rows={2} />}
      {STAGES.map(({ value, label }) => {
        const items = (photos.data ?? []).filter((p) => p.stage === value)
        return (
          <Section
            key={value}
            title={label}
            trailing={<span className="text-muted-foreground">{items.length}</span>}
          >
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
              {items.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setOpened(p)}
                  className="relative aspect-square overflow-hidden rounded-lg bg-muted"
                  aria-label={p.caption ? `Фото: ${p.caption}` : 'Відкрити фото'}
                >
                  {p.url ? (
                    <img
                      src={p.url}
                      alt={p.caption}
                      loading="lazy"
                      className="size-full object-cover"
                    />
                  ) : (
                    <ImageOff className="m-auto size-6 text-muted-foreground" />
                  )}
                </button>
              ))}
              <AddPhotoButton
                disabled={upload.isPending}
                onFiles={(f) => onFiles(value, f)}
                label={label}
              />
            </div>
          </Section>
        )
      })}
      <PhotoViewer photo={opened} objectId={objectId} onClose={() => setOpened(null)} />
    </div>
  )
}

function AddPhotoButton({
  onFiles,
  disabled,
  label,
}: {
  onFiles: (files: FileList | null) => void
  disabled?: boolean
  label: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => ref.current?.click()}
        className="grid aspect-square place-items-center content-center gap-1 rounded-lg border border-dashed border-input bg-card text-xs font-semibold text-muted-foreground hover:text-foreground disabled:opacity-50"
        aria-label={`Додати фото: ${label}`}
      >
        <Camera className="size-6" />
        Фото
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          onFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </>
  )
}

function PhotoViewer({
  photo,
  objectId,
  onClose,
}: {
  photo: Photo | null
  objectId: string
  onClose: () => void
}) {
  const update = useUpdatePhoto(objectId)
  const remove = useDeletePhoto(objectId)
  const [caption, setCaption] = useState('')
  const [stage, setStage] = useState<PhotoStage>('before')
  const [confirming, setConfirming] = useState(false)

  const [shownId, setShownId] = useState<string | null>(null)
  if (photo && photo.id !== shownId) {
    setShownId(photo.id)
    setCaption(photo.caption)
    setStage(photo.stage as PhotoStage)
  }

  const dirty = photo && (caption.trim() !== photo.caption || stage !== photo.stage)

  return (
    <>
      <Dialog open={Boolean(photo) && !confirming} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[94dvh] gap-3 overflow-y-auto rounded-2xl p-4 sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-display text-lg font-semibold">Фото</DialogTitle>
            <DialogDescription className="sr-only">Перегляд, підпис і група фото</DialogDescription>
          </DialogHeader>
          {photo?.url ? (
            <img
              src={photo.url}
              alt={photo.caption}
              className="max-h-[60dvh] w-full rounded-lg bg-muted object-contain"
            />
          ) : (
            <div className="grid h-48 place-items-center rounded-lg bg-muted text-sm text-muted-foreground">
              Фото недоступне
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
            <FormField label="Підпис" htmlFor="photo-caption">
              <Input
                id="photo-caption"
                value={caption}
                maxLength={300}
                onChange={(e) => setCaption(e.target.value)}
              />
            </FormField>
            <FormField label="Група" htmlFor="photo-stage">
              <NativeSelect
                id="photo-stage"
                value={stage}
                onChange={(e) => setStage(e.target.value as PhotoStage)}
              >
                {STAGES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" size="lg" onClick={() => setConfirming(true)}>
              <Trash2 /> Видалити
            </Button>
            <Button
              size="lg"
              disabled={!dirty || update.isPending}
              onClick={() =>
                photo &&
                update.mutate(
                  { id: photo.id, stage, caption: caption.trim() },
                  {
                    onSuccess: () => {
                      toast.success('Збережено')
                      onClose()
                    },
                    onError: (e) => toast.error(errorMessage(e)),
                  },
                )
              }
            >
              Зберегти
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Видалити фото?"
        consequence="фото зникне з об'єкта назавжди — його не можна буде відновити."
        confirmLabel="Видалити"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          photo &&
          remove.mutate(photo, {
            onSuccess: () => {
              toast.success('Фото видалено')
              setConfirming(false)
              onClose()
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </>
  )
}
