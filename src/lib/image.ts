/** Розміри після стиснення: довша сторона ≤ max, пропорції зберігаються, без збільшення. */
export function fitSize(
  width: number,
  height: number,
  max = 1600,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

/**
 * Стискає фото в браузері до JPEG (довша сторона 1600 px), враховуючи поворот з камери.
 * Кидає зрозумілу помилку, якщо формат браузер не відкриває (наприклад, HEIC у Chrome).
 */
export async function compressImage(file: File, max = 1600, quality = 0.82): Promise<Blob> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error(`Не вдалося відкрити «${file.name}». Підходять фото JPEG, PNG або WebP.`)
  }
  const { width, height } = fitSize(bitmap.width, bitmap.height, max)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Браузер не може обробити фото')
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  )
  if (!blob) throw new Error(`Не вдалося стиснути «${file.name}»`)
  if (blob.size > 5 * 1024 * 1024) throw new Error(`«${file.name}» завелике навіть після стиснення`)
  return blob
}
