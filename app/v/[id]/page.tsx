import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { createClient } from '@supabase/supabase-js'
import PublicShell from '@/components/PublicShell'
import { cleanString } from '@/lib/cleanText'

// The page a shared video link opens: www.reelezy.com.au/v/<id> instead of a long storage address.
// Only finished videos show, and only to people who have the link (the id cannot be guessed).
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

const getVideo = cache(async (id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await admin.from('renders').select('id, output_url, title, caption, status').eq('id', id).maybeSingle()
  if (!data || data.status !== 'done' || !data.output_url || !/^https:\/\//i.test(data.output_url)) return null
  return { url: data.output_url as string, title: cleanString((data.title as string) || '').trim() || 'A video made with Reelezy', caption: cleanString((data.caption as string) || '').trim() }
})

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const v = await getVideo(id)
  if (!v) return { title: 'Video not found | Reelezy', robots: { index: false } }
  const description = (v.caption || 'Watch this video, made with Reelezy.').slice(0, 200)
  return {
    title: `${v.title} | Reelezy`,
    description,
    robots: { index: false, follow: false },
    alternates: { canonical: `/v/${id}` },
    openGraph: { type: 'video.other', title: v.title, description, url: `/v/${id}`, videos: [{ url: v.url, secureUrl: v.url, type: 'video/mp4', width: 1080, height: 1920 }] },
    twitter: { card: 'player', title: v.title, description },
  }
}

export default async function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const v = await getVideo(id)
  if (!v) notFound()
  return (
    <PublicShell from="shared-video">
      <section className="pg" style={{ paddingTop: 40 }}>
        <div className="lp-wrap" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
          <h1 className="lp-h3" style={{ textAlign: 'center', margin: 0, maxWidth: 640 }}>{v.title}</h1>
          <video src={v.url} controls playsInline preload="metadata" style={{ width: 'min(100%, 420px)', maxHeight: '78vh', aspectRatio: '9 / 16', background: '#000', borderRadius: 6, objectFit: 'contain' }} />
          {v.caption && <p style={{ maxWidth: 520, margin: 0, fontSize: 15, lineHeight: 1.65, color: '#333', whiteSpace: 'pre-wrap', textAlign: 'center' }}>{v.caption}</p>}
          <div className="pg-cta" style={{ marginTop: 32, width: '100%', boxSizing: 'border-box' }}>
            <div>
              <h2 className="lp-h3">Made with Reelezy</h2>
              <p>Reelezy tells small businesses what to film, gives them a script to read, then edits the reel with captions and music.</p>
            </div>
            <Link href="/signup?from=shared-video" className="lp-btn">Make your own free</Link>
          </div>
        </div>
      </section>
    </PublicShell>
  )
}
