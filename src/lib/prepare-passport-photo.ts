import { passportPhotoLimit } from './member-details'

export async function preparePassportPhoto(source: File, signal: AbortSignal) {
  signal.throwIfAborted()
  const invalid = new Error('invalid_photo')
  if (source.size <= 0 || source.size > 16 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(source.type)) throw invalid
  const signature = source.type === 'image/jpeg' ? [255, 216, 255] : [137, 80, 78, 71, 13, 10, 26, 10]
  const header = new Uint8Array(await source.slice(0, 8).arrayBuffer())
  signal.throwIfAborted()
  if (!signature.every((v, i) => header[i] === v)) throw invalid
  // Rasterize upright on-device. The upload contains neither the filename
  // nor the original EXIF/GPS metadata. Never render the source as a URL.
  const canvas = document.createElement('canvas')
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
  try {
    signal.throwIfAborted()
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 50_000_000) throw invalid
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw invalid
    for (const edge of [2400, 1920, 1440]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      context.fillStyle = 'white'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
      signal.throwIfAborted()
      if (blob && blob.type === 'image/jpeg' && blob.size && blob.size <= passportPhotoLimit) {
        return new File([blob], 'photo.jpg', { type: blob.type })
      }
    }
    throw invalid
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}
