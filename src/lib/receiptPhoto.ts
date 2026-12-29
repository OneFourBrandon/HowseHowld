// Claude looks at an image in 28 pixel squares, up to this many and this long. A bigger
// one is shrunk before it is read, which would move every box, so it is shrunk here first.
const PATCH = 28
const MAX_PATCHES = 4784
const MAX_EDGE = 2576

/** The largest size, in the same proportions, that is read without being shrunk. */
export function readableSize(width: number, height: number) {
  const at = (scale: number) => ({
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  })
  const fits = (size: { width: number; height: number }) => {
    const across = Math.ceil(size.width / PATCH)
    const down = Math.ceil(size.height / PATCH)
    return across * PATCH <= MAX_EDGE && down * PATCH <= MAX_EDGE && across * down <= MAX_PATCHES
  }
  if (fits({ width, height })) return { width, height }
  let low = 0
  let high = 1
  for (let step = 0; step < 24; step += 1) {
    const middle = (low + high) / 2
    if (fits(at(middle))) low = middle
    else high = middle
  }
  return at(low)
}

export interface PreparedReceipt {
  file: File
  width: number
  height: number
}

/** Turns a photo upright and resizes it to what the model reads. The same picture is kept as the receipt. */
export async function prepareReceipt(photo: File): Promise<PreparedReceipt> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('That photo could not be opened. Choose a JPG or PNG.')
  }
  const { width, height } = readableSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser could not prepare the photo.')
  // A JPEG has no transparency; without this a see-through PNG would turn black.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88))
  if (!blob) throw new Error('This browser could not prepare the photo.')
  return { file: new File([blob], 'receipt.jpg', { type: 'image/jpeg' }), width, height }
}

export const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result).split(',')[1])
  reader.onerror = () => reject(new Error('That photo could not be read.'))
  reader.readAsDataURL(file)
})
