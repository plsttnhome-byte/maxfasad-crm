import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Tables } from '@/lib/database.types'
import { compressImage } from '@/lib/image'
import { db } from '@/lib/supabase'

export const PHOTO_BUCKET = 'object-photos'
export type PhotoStage = 'before' | 'during' | 'after'
export const STAGES: { value: PhotoStage; label: string }[] = [
  { value: 'before', label: 'До початку' },
  { value: 'during', label: 'Під час' },
  { value: 'after', label: 'Після' },
]

export type Photo = Tables<'object_photos'> & { url: string | null }

const photoKey = (objectId: string) => ['photos', objectId] as const

/** Фото об'єкта з тимчасовими підписаними посиланнями (1 година). */
export function usePhotos(objectId: string | undefined) {
  return useQuery({
    queryKey: photoKey(objectId ?? ''),
    enabled: Boolean(objectId),
    staleTime: 30 * 60 * 1000,
    queryFn: async (): Promise<Photo[]> => {
      const { data, error } = await db()
        .from('object_photos')
        .select('*')
        .eq('object_id', objectId ?? '')
        .order('created_at')
      if (error) throw error
      if (data.length === 0) return []
      const { data: signed, error: signError } = await db()
        .storage.from(PHOTO_BUCKET)
        .createSignedUrls(
          data.map((p) => p.storage_path),
          3600,
        )
      if (signError) throw signError
      const urls = new Map(signed.map((s) => [s.path, s.signedUrl]))
      return data.map((p) => ({ ...p, url: urls.get(p.storage_path) ?? null }))
    },
  })
}

/**
 * Завантаження: стиснути → файл у {owner}/{object}/{uuid}.jpg → запис у базі.
 * Якщо запис не створився — одразу прибрати файл (інакше його прибере щоденне очищення).
 */
export function useUploadPhotos(objectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ files, stage }: { files: File[]; stage: PhotoStage }) => {
      const { data: auth } = await db().auth.getUser()
      const owner = auth.user?.id
      if (!owner) throw new Error('Потрібно увійти')
      const failed: string[] = []
      for (const file of files) {
        try {
          const blob = await compressImage(file)
          const path = `${owner}/${objectId}/${crypto.randomUUID()}.jpg`
          const up = await db().storage.from(PHOTO_BUCKET).upload(path, blob, {
            contentType: 'image/jpeg',
            upsert: false,
          })
          if (up.error) throw up.error
          const { error } = await db()
            .from('object_photos')
            .insert({ object_id: objectId, stage, storage_path: path })
          if (error) {
            await db().storage.from(PHOTO_BUCKET).remove([path])
            throw error
          }
        } catch (e) {
          failed.push(e instanceof Error ? e.message : file.name)
        }
      }
      return { uploaded: files.length - failed.length, failed }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: photoKey(objectId) }),
  })
}

export function useUpdatePhoto(objectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      stage,
      caption,
    }: {
      id: string
      stage: PhotoStage
      caption: string
    }) => {
      const { error } = await db().from('object_photos').update({ stage, caption }).eq('id', id)
      if (error) throw error
    },
    onSettled: () => qc.invalidateQueries({ queryKey: photoKey(objectId) }),
  })
}

/**
 * Видалення: спершу запис (фото зникає з CRM), потім файл через Storage API.
 * Якщо файл не видалився — він невидимий і зникне під час щоденного очищення.
 */
export function useDeletePhoto(objectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (photo: { id: string; storage_path: string }) => {
      const { error } = await db().from('object_photos').delete().eq('id', photo.id)
      if (error) throw error
      const removed = await db().storage.from(PHOTO_BUCKET).remove([photo.storage_path])
      return { fileRemoved: !removed.error && (removed.data?.length ?? 0) > 0 }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: photoKey(objectId) }),
  })
}

const CLEANUP_KEY = 'maxfasad:photo-cleanup-at'

/** Раз на добу після входу: прибрати файли без запису, старші за 24 год. Тихо, без повідомлень. */
export async function cleanupOrphanPhotos(now = Date.now()): Promise<number> {
  try {
    const last = Number(localStorage.getItem(CLEANUP_KEY) ?? 0)
    if (now - last < 24 * 60 * 60 * 1000) return 0
  } catch {
    // localStorage недоступний — просто пробуємо
  }
  const { data, error } = await db().rpc('list_orphan_photo_files')
  if (error) return 0
  const paths = (data ?? []) as unknown as string[]
  if (paths.length > 0) await db().storage.from(PHOTO_BUCKET).remove(paths)
  try {
    localStorage.setItem(CLEANUP_KEY, String(now))
  } catch {
    // не критично
  }
  return paths.length
}
