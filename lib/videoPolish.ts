// Finishing touches for a video, chosen in the editor and done on the render server.
export type EndCardSettings = { on: boolean; line1: string; line2: string; color: string; logo: boolean }
export type CoverSettings = { on: boolean; time: number; text: string }
export type PolishSettings = {
  cleanVoice: boolean
  duckMusic: boolean
  cutFillers: boolean
  reframe: boolean
  feedCopy: boolean
  endCard: EndCardSettings
  cover: CoverSettings
}

export const DEFAULT_POLISH: PolishSettings = {
  cleanVoice: true,
  duckMusic: true,
  cutFillers: true,
  reframe: false,
  feedCopy: false,
  endCard: { on: false, line1: '', line2: '', color: '#111111', logo: true },
  cover: { on: true, time: 1, text: '' },
}

// The look a business saves once and every new video starts with
export type BrandKit = {
  color?: string
  captionPreset?: string
  captionFontFamily?: string
  captionColor?: string
  captionBg?: string | null
  captionBorderColor?: string
  captionPosition?: 'bottom' | 'top' | 'center'
  look?: string
  endCard?: { on: boolean; line1: string; line2: string; logo: boolean }
}

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function cleanBrandKit(raw: unknown): BrandKit | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const kit: BrandKit = {}
  if (isHex(o.color)) kit.color = o.color
  if (typeof o.captionPreset === 'string') kit.captionPreset = str(o.captionPreset, 40)
  if (typeof o.captionFontFamily === 'string') kit.captionFontFamily = str(o.captionFontFamily, 60)
  if (isHex(o.captionColor)) kit.captionColor = o.captionColor
  if (o.captionBg === null || isHex(o.captionBg)) kit.captionBg = o.captionBg as string | null
  if (isHex(o.captionBorderColor)) kit.captionBorderColor = o.captionBorderColor
  if (o.captionPosition === 'bottom' || o.captionPosition === 'top' || o.captionPosition === 'center') kit.captionPosition = o.captionPosition
  if (typeof o.look === 'string' && ['none', 'warm', 'cool', 'vivid', 'soft', 'bw'].includes(o.look)) kit.look = o.look
  if (o.endCard && typeof o.endCard === 'object') {
    const e = o.endCard as Record<string, unknown>
    kit.endCard = { on: e.on === true, line1: str(e.line1, 60), line2: str(e.line2, 80), logo: e.logo !== false }
  }
  return kit
}
