'use client'

import { useState } from 'react'
import Dropdown from '@/components/Dropdown'
import { authFetch } from '@/lib/authFetch'
import { smallJpeg } from '@/lib/smallJpeg'
import { CAROUSEL_OBJECTIVES } from '@/lib/carouselObjectives'

const LABELS = ['Short', 'Medium', 'Longer']

// Writes a carousel caption with AI: pick what the post is for, add anything to mention, then pick one of three captions.
// getPictures returns the pictures in order; they are shrunk before sending so the AI can look at them.
export default function CarouselCaptionAI({ getPictures, onUse, disabled }: {
  getPictures: () => Promise<Blob[]>
  onUse: (caption: string) => void
  disabled?: boolean
}) {
  const [objective, setObjective] = useState('')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [captions, setCaptions] = useState<string[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [withTags, setWithTags] = useState(true)

  const write = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const blobs = (await getPictures()).slice(0, 6)
      const images = (await Promise.all(blobs.map((b) => smallJpeg(b)))).filter(Boolean)
      if (images.length === 0 && !details.trim()) { setError('Add some pictures first, or say what the post is about.'); return }
      const res = await authFetch('/api/carousel-caption', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ objective, details, images }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'Something went wrong. Please try again.'); return }
      setCaptions(data.captions || [])
      setTags(data.hashtags || [])
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const use = (c: string) => onUse(withTags && tags.length ? `${c}\n\n${tags.join(' ')}` : c)

  const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: 'var(--ink)', margin: '0 0 6px', display: 'block' }
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 4, background: 'var(--card-bg)', padding: 14, display: 'grid', gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6 }}>Write the caption with AI</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 12 }}>
        <div>
          <span style={label} id="carousel-objective-label">What is this post for?</span>
          <Dropdown ariaLabel="What is this post for?" value={objective} onChange={setObjective} options={CAROUSEL_OBJECTIVES} placeholder="Pick one (optional)" disabled={busy || disabled} listHeight={300} />
        </div>
        <div>
          <label htmlFor="carousel-details" style={label}>Anything to mention? <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(optional)</span></label>
          <input id="carousel-details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={400} disabled={busy || disabled}
            placeholder="For example: Terrigal Beach Market, back on 20 Dec"
            style={{ width: '100%', height: 40, padding: '0 12px', borderRadius: 4, border: '1px solid rgba(128,128,128,0.25)', background: 'var(--card-bg)', color: 'var(--ink)', fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box' }} />
        </div>
      </div>
      <div>
        <button type="button" onClick={write} disabled={busy || disabled}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--coral)', color: '#fff', border: 'none', borderRadius: 4, padding: '9px 16px', fontSize: 13, fontWeight: 600, cursor: busy || disabled ? 'default' : 'pointer', opacity: busy || disabled ? 0.6 : 1, fontFamily: 'inherit' }}>
          {busy ? 'Looking at your pictures...' : captions.length ? 'Write new captions' : 'Write captions'}
        </button>
        <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>The AI looks at your pictures (up to the first 6) and writes three captions to pick from.</p>
      </div>
      {error && <p role="alert" style={{ margin: 0, fontSize: 12, color: '#D92D20' }}>{error}</p>}
      {captions.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }} aria-live="polite">
          {captions.map((c, i) => (
            <div key={i} style={{ border: '1px solid var(--line)', borderRadius: 4, padding: 12, background: '#fff', display: 'grid', gap: 8 }}>
              <p style={{ margin: 0, fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: 0.4, textTransform: 'uppercase' }}>{LABELS[i] || 'Caption'}</p>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>{c}</p>
              <button type="button" onClick={() => use(c)} style={{ justifySelf: 'start', display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: 4, padding: '7px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Use this caption</button>
            </div>
          ))}
          {tags.length > 0 && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={withTags} onChange={(e) => setWithTags(e.target.checked)} style={{ marginTop: 2, accentColor: 'var(--coral)' }} />
              <span>Add these hashtags at the end: {tags.join(' ')}</span>
            </label>
          )}
        </div>
      )}
    </div>
  )
}
