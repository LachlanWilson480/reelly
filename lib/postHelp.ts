// Helpers for posting from a computer, where the browser cannot hand files straight to Facebook or Instagram.

// Meta Business Suite's post composer: posts to a Facebook Page and its linked Instagram account at the same time
export const META_COMPOSER = 'https://business.facebook.com/latest/composer'
export const INSTAGRAM_WEB = 'https://www.instagram.com/'

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// Saves a file to the computer's Downloads folder
export function saveBlob(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 4000)
}

// Saves several files one after another (browsers may ask once to allow multiple downloads)
export async function saveBlobs(files: { blob: Blob; name: string }[]) {
  for (const f of files) {
    saveBlob(f.blob, f.name)
    await new Promise((r) => setTimeout(r, 350))
  }
}

export const extOf = (path: string, type = '') => {
  const m = path.match(/\.([a-z0-9]{2,5})$/i)
  if (m) return m[1].toLowerCase()
  if (type.includes('png')) return 'png'
  if (type.includes('webp')) return 'webp'
  return 'jpg'
}

// Opens a site in a new tab. Returns false when the browser blocked it, so a link can be shown instead.
export function openTab(url: string): boolean {
  const win = window.open(url, '_blank')
  if (!win) return false
  try { win.opener = null } catch { /* fine */ }
  return true
}
