// Makes a small JPEG copy of a picture (640px on the long side) as a data URL, so the AI can look at it cheaply.
// Returns '' when the browser cannot read the picture (for example a HEIC photo in Chrome).
export async function smallJpeg(source: Blob, max = 640, quality = 0.72): Promise<string> {
  try {
    const url = URL.createObjectURL(source)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image()
        i.onload = () => resolve(i)
        i.onerror = () => reject(new Error('could not read picture'))
        i.src = url
      })
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
      const w = Math.max(1, Math.round(img.naturalWidth * scale))
      const h = Math.max(1, Math.round(img.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return ''
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0, w, h)
      return canvas.toDataURL('image/jpeg', quality)
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    return ''
  }
}
