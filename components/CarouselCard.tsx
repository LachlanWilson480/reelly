'use client'

import { useEffect, useRef, useState } from 'react'
import { FaFacebook, FaInstagram } from 'react-icons/fa6'
import Icon from '@/components/Icon'
import CarouselCaptionAI from '@/components/CarouselCaptionAI'
import { carouselImageUrls, downloadCarousel } from '@/lib/carouselFiles'
import { cleanString } from '@/lib/cleanText'
import { authFetch } from '@/lib/authFetch'
import { META_COMPOSER, INSTAGRAM_WEB, copyText, saveBlobs, extOf, openTab } from '@/lib/postHelp'

export type CarouselItem = { id: string; image_paths: string[]; caption: string | null; created_at: string }

const btn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 4, padding: '7px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }
export const carouselBtn = {
  primary: { ...btn, background: 'var(--coral)', color: '#fff', border: '1px solid var(--coral)' } as React.CSSProperties,
  secondary: { ...btn, background: '#fff', color: 'var(--ink)', border: '1px solid var(--line)' } as React.CSSProperties,
  danger: { ...btn, background: '#fff', color: '#D92D20', border: '1px solid #D92D20' } as React.CSSProperties,
}

// One saved carousel: its pictures in order, the caption, and what you can do with it.
// Used on the Carousel page and in Publish.
export default function CarouselCard({ c, index, onDelete, onPublish }: { c: CarouselItem; index?: number; onDelete?: () => void; onPublish?: () => void }) {
  const [urls, setUrls] = useState<string[]>([])
  const [busy, setBusy] = useState<'' | 'download' | 'delete'>('')
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [failed, setFailed] = useState('')
  const pathsKey = c.image_paths.join('|')

  useEffect(() => {
    let live = true
    carouselImageUrls(c.image_paths, 6).then((u) => { if (live) setUrls(u) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathsKey])

  // The caption can be changed here, so the card keeps its own copy after a save
  const [savedCaption, setSavedCaption] = useState<string | null>(c.caption)
  const caption = savedCaption ? cleanString(savedCaption) : ''
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [sharing, setSharing] = useState(false)

  // The full pictures, fetched once and kept for the AI and for sharing
  const blobsRef = useRef<Promise<Blob[]> | null>(null)
  const getBlobs = () => {
    if (!blobsRef.current) {
      blobsRef.current = carouselImageUrls(c.image_paths).then((list) => Promise.all(list.map((u) => fetch(u).then((r) => (r.ok ? r.blob() : null)).catch(() => null))))
        .then((list) => list.filter((b): b is Blob => !!b))
      blobsRef.current.then((b) => { if (b.length === 0) blobsRef.current = null })
    }
    return blobsRef.current
  }

  const saveCaption = async () => {
    setSaving(true); setFailed('')
    try {
      const res = await authFetch('/api/carousel-caption', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, caption: draft }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setFailed(data.error || 'Could not save the caption. Please try again.'); return }
      setSavedCaption(data.caption ?? null)
      setEditing(false)
    } catch { setFailed('Could not save the caption. Please try again.') } finally { setSaving(false) }
  }
  const n = c.image_paths.length
  const extra = n - Math.min(n, 6)

  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 4, background: '#fff', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'thin' }} aria-label={`${n} pictures`}>
        {Array.from({ length: Math.min(n, 6) }).map((_, i) => (
          <div key={i} style={{ position: 'relative', width: 76, aspectRatio: '4 / 5', flexShrink: 0, borderRadius: 4, overflow: 'hidden', background: 'var(--sand)' }}>
            {urls[i] && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={urls[i]} alt={`Picture ${i + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            )}
            <span style={{ position: 'absolute', left: 4, top: 4, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 10, fontWeight: 700, borderRadius: 2, padding: '1px 5px' }}>{i + 1}</span>
            {i === 5 && extra > 0 && <span style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.55)', color: '#fff', fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+{extra}</span>}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{typeof index === 'number' ? `Carousel ${index + 1}` : 'Carousel'}</p>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{n} {n === 1 ? 'picture' : 'pictures'} · {new Date(c.created_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      </div>
      {editing ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <CarouselCaptionAI getPictures={getBlobs} onUse={setDraft} disabled={saving} />
          <label htmlFor={`cap-${c.id}`} style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>Caption</label>
          <textarea id={`cap-${c.id}`} value={draft} onChange={(e) => setDraft(e.target.value)} rows={draft.length > 140 ? 6 : 3} maxLength={2200} placeholder="Write your own, or use one the AI wrote above"
            style={{ width: '100%', padding: '10px 12px', borderRadius: 4, border: '1px solid var(--line)', background: 'var(--card-bg)', color: 'var(--ink)', fontSize: 13, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={saveCaption} disabled={saving} style={{ ...carouselBtn.primary, opacity: saving ? 0.7 : 1 }}>{saving ? 'Saving...' : 'Save caption'}</button>
            <button type="button" onClick={() => { setEditing(false); setFailed('') }} disabled={saving} style={carouselBtn.secondary}>Cancel</button>
          </div>
        </div>
      ) : caption ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <p style={{ flex: '1 1 220px', margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{caption}</p>
          <button type="button" onClick={() => { void navigator.clipboard.writeText(caption).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }} style={carouselBtn.secondary} aria-label="Copy caption">
            <Icon n={copied ? 'check' : 'copy'} />{copied ? 'Copied' : 'Copy caption'}
          </button>
          <button type="button" onClick={() => { setDraft(savedCaption || ''); setEditing(true) }} style={carouselBtn.secondary}>Edit caption</button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)', flex: 1 }}>No caption yet.</p>
          <button type="button" onClick={() => { setDraft(''); setEditing(true) }} style={carouselBtn.secondary}>Write a caption</button>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" disabled={busy === 'download'} onClick={async () => { setBusy('download'); setFailed(''); const ok = await downloadCarousel(c.image_paths, `carousel${typeof index === 'number' ? `-${index + 1}` : ''}.zip`).catch(() => false); if (!ok) setFailed('Could not download the pictures. Please try again.'); setBusy('') }} style={{ ...carouselBtn.primary, opacity: busy === 'download' ? 0.7 : 1 }}>
          <Icon n="download" />{busy === 'download' ? 'Preparing...' : 'Download pictures'}
        </button>
        <button type="button" onClick={() => setSharing((v) => !v)} aria-expanded={sharing} style={carouselBtn.secondary}><Icon n="share" />Share</button>
        {onPublish && <button type="button" onClick={onPublish} style={carouselBtn.secondary}>Open in Publish</button>}
        <span style={{ flex: 1 }} />
        {onDelete && (confirm ? (
          <>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Delete this carousel?</span>
            <button type="button" onClick={() => setConfirm(false)} style={carouselBtn.secondary}>Keep</button>
            <button type="button" disabled={busy === 'delete'} onClick={() => { setBusy('delete'); onDelete() }} style={{ ...carouselBtn.danger, background: '#D92D20', color: '#fff' }}>Delete</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} style={carouselBtn.danger}>Delete</button>
        ))}
      </div>
      {sharing && <CarouselShare paths={c.image_paths} getBlobs={getBlobs} caption={caption} onClose={() => setSharing(false)} />}
      {failed && <p role="alert" style={{ margin: 0, fontSize: 12, color: '#D92D20' }}>{failed}</p>}
    </div>
  )
}

// Share a carousel. On a phone the pictures go straight into Instagram or Facebook through the share menu.
// On a computer they are saved and Meta Business Suite or Instagram opens, with the caption ready to paste.
function CarouselShare({ paths, getBlobs, caption, onClose }: { paths: string[]; getBlobs: () => Promise<Blob[]>; caption: string; onClose: () => void }) {
  // Phones and tablets only: a Mac's share menu has no Instagram or Facebook, so computers get the Meta Business Suite route
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
    && typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  const [files, setFiles] = useState<File[]>([])
  const [prep, setPrep] = useState<'loading' | 'ready' | 'none'>(canShare ? 'loading' : 'none')
  const [note, setNote] = useState('')
  const [capCopied, setCapCopied] = useState(false)
  const [blocked, setBlocked] = useState('')

  // Pictures are fetched when the panel opens, because phones only open the share menu straight after a tap
  useEffect(() => {
    let live = true
    getBlobs().then((blobs) => {
      if (!live) return
      const list = blobs.map((b, i) => new File([b], `picture-${i + 1}.${extOf(paths[i] || '', b.type)}`, { type: b.type || 'image/jpeg' }))
      setFiles(list)
      setPrep(canShare && list.length > 0 && navigator.canShare({ files: list }) ? 'ready' : 'none')
    }).catch(() => { if (live) setPrep('none') })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const copyCap = async () => { if (await copyText(caption)) { setCapCopied(true); setTimeout(() => setCapCopied(false), 2000) } }
  const send = async () => {
    try { await navigator.share({ files, text: caption || undefined }) } catch { /* closed the share menu */ }
  }
  const openAndSave = async (where: 'meta' | 'instagram') => {
    const site = where === 'meta' ? META_COMPOSER : INSTAGRAM_WEB
    const opened = openTab(site)
    if (caption) await copyText(caption)
    const blobs = files.length ? files : await getBlobs()
    if (blobs.length === 0) { setNote('Could not get the pictures. Use Download pictures instead.'); return }
    await saveBlobs(blobs.map((b, i) => ({ blob: b, name: b instanceof File ? b.name : `picture-${i + 1}.${extOf(paths[i] || '', b.type)}` })))
    const caps = caption ? ' and paste the caption, it is already copied' : ''
    setBlocked(opened ? '' : site)
    setNote(where === 'meta'
      ? `Meta Business Suite ${opened ? 'is open in a new tab' : 'did not open, use the link below'}. Pick your business Page (and Instagram) at the top, add the ${blobs.length} pictures from your Downloads in order (picture-1 first)${caps}.`
      : `Instagram ${opened ? 'is open in a new tab' : 'did not open, use the link below'}. Press Create, add the ${blobs.length} pictures from your Downloads in order (picture-1 first)${caps}.`)
  }

  const chip: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: 'var(--ink)', padding: '8px 14px', borderRadius: 999, background: '#fff', border: '1px solid var(--line)', cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 6 }
  const small: React.CSSProperties = { margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }
  return (
    <div role="region" aria-label="Share these pictures" style={{ border: '1px solid var(--line)', borderRadius: 4, padding: 14, background: 'var(--sand)', display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Share these pictures</p>
        <button type="button" onClick={onClose} aria-label="Close share" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: 4, display: 'inline-flex' }}><Icon n="close" /></button>
      </div>
      {prep !== 'none' ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {caption && (
            <button type="button" onClick={copyCap} style={{ ...carouselBtn.secondary, justifyContent: 'center', padding: '11px 16px', fontSize: 14 }}>
              <Icon n={capCopied ? 'check' : 'copy'} />{capCopied ? 'Caption copied' : '1. Copy the caption'}
            </button>
          )}
          <button type="button" onClick={send} disabled={prep !== 'ready'} style={{ ...carouselBtn.primary, justifyContent: 'center', padding: '11px 16px', fontSize: 14, opacity: prep === 'ready' ? 1 : 0.7 }}>
            <Icon n="share" />{prep === 'loading' ? 'Getting the pictures ready...' : `${caption ? '2. ' : ''}Send the ${files.length} pictures`}
          </button>
          <p style={small}>Opens your phone&apos;s share menu. Pick Instagram or Facebook and the pictures go in as one post, in this order.{caption ? ' Paste the caption when it asks.' : ''}</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={chip} onClick={() => openAndSave('meta')}><span aria-hidden style={{ display: 'inline-flex', fontSize: 16 }}><FaFacebook color="#0866FF" /></span>Facebook Page or Instagram</button>
            <button type="button" style={chip} onClick={() => openAndSave('instagram')}><span aria-hidden style={{ display: 'inline-flex', fontSize: 16 }}><FaInstagram color="#E1306C" /></span>Instagram</button>
            {caption && <button type="button" style={chip} onClick={copyCap}><Icon n={capCopied ? 'check' : 'copy'} />{capCopied ? 'Caption copied' : 'Copy caption'}</button>}
          </div>
          <p style={small}>Saves the pictures to your computer, copies the caption and opens the site so you can post them as your business. On a phone, Share sends them straight into the Instagram or Facebook app.</p>
        </div>
      )}
      {note && <p role="status" style={{ ...small, color: 'var(--ink)' }}>{note}</p>}
      {blocked && <a href={blocked} target="_blank" rel="noreferrer" style={{ ...small, color: 'var(--coral)', fontWeight: 600 }}>Open {blocked.includes('instagram') ? 'Instagram' : 'Meta Business Suite'}</a>}
    </div>
  )
}
