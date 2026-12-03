/**
 * Client-side prep for pasted images: keep what's small, shrink what isn't.
 * Vision models downscale anything past ~2k px anyway, so sending more only
 * costs upload time, disk, and tokens.
 */

export const MAX_IMAGE_EDGE = 2048
const KEEP_AS_IS_BYTES = 1.5 * 1024 * 1024
const HARD_LIMIT_BYTES = 10 * 1024 * 1024
const ACCEPTED = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export const ACCEPTED_IMAGE_TYPES = [...ACCEPTED].join(',')

export function isAcceptedImage(file: File): boolean {
  return ACCEPTED.has(file.type)
}

/** Image files from a paste or drop, in order. */
export function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  const files: File[] = []
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  if (files.length === 0) {
    for (const file of Array.from(data.files ?? [])) {
      if (file.type.startsWith('image/')) files.push(file)
    }
  }
  return files
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image'))
    reader.readAsDataURL(blob)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not decode image'))
    img.src = src
  })
}

/** Returns a data URL ready to upload, downscaled/re-encoded when worthwhile. */
export async function prepareImage(file: File): Promise<string> {
  if (!isAcceptedImage(file)) {
    throw new Error('Only PNG, JPEG, WebP, and GIF images can be attached')
  }
  const original = await readAsDataUrl(file)
  // GIFs may be animated; re-encoding would flatten them.
  if (file.type === 'image/gif') {
    if (file.size > HARD_LIMIT_BYTES) throw new Error('GIF is too large (max 10 MB)')
    return original
  }

  const img = await loadImage(original)
  const longest = Math.max(img.naturalWidth, img.naturalHeight)
  if (longest <= MAX_IMAGE_EDGE && file.size <= KEEP_AS_IS_BYTES) return original

  const scale = Math.min(1, MAX_IMAGE_EDGE / longest)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return original
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  // PNG keeps transparency and crisp screenshots; switch to JPEG only when PNG stays heavy.
  const asPng = canvas.toDataURL('image/png')
  if (asPng.length * 0.75 <= KEEP_AS_IS_BYTES * 2) return asPng
  return canvas.toDataURL('image/jpeg', 0.88)
}
