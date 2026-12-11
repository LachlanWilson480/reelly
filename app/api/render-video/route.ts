import { rateLimit } from '@/lib/rateLimit'
import { isOwnPath } from '@/lib/ownPath'
import { BADGE_SPOT, BADGE_SRC } from '@/lib/madeWithBadge'
import { creatorActive } from '@/lib/creatorAccount'
import { userIdsForEmail } from '@/lib/userIdsForEmail'
import { getMonthStartISO } from '@/lib/billingMonth'
import { getAuthedUser } from '@/lib/getAuthedUser'
import { songForRender, soundstripeOn } from '@/lib/soundstripe'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

type ClipTrim = { trimStart?: number; trimLength?: number; duration?: number }
type ClipSetting = { crop?: { x?: unknown; y?: unknown; w?: unknown; h?: unknown }; place?: { x?: unknown; y?: unknown; s?: unknown }; appearance?: { touchUp?: unknown; light?: unknown; look?: unknown }; muted?: boolean; volume?: number; fit?: 'crop' | 'cover' | 'contain'; position?: string; speed?: number; filter?: string; rotate?: number; flipH?: boolean; flipV?: boolean; letterbox?: boolean; landscape?: string }

const BASIC_CAP_MIN = 25
const PRO_CAP_MIN = 25
const PREMIUM_CAP_MIN = 60

async function getPlan(userId: string | undefined): Promise<'free' | 'basic' | 'mid' | 'top'> {
  if (!userId) return 'free'
  const { data } = await supabaseAdmin
    .from('subscriptions')
    .select('plan, status')
    .eq('user_id', userId)
    .maybeSingle()
  if (!data || (data.status !== 'active' && data.status !== 'trialing')) return 'free'
  if (data.plan === 'basic') return 'basic'
  if (data.plan === 'top') return 'top'
  return 'mid'
}

// The finishing touches as the render server expects them. The ending card's logo is the business's own logo.
async function cleanPolishInput(raw: unknown, userId: string) {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d)
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
  const out: Record<string, unknown> = {
    cleanVoice: o.cleanVoice === true, duckMusic: o.duckMusic === true, cutFillers: o.cutFillers === true,
    reframe: o.reframe === true, feedCopy: o.feedCopy === true,
  }
  const e = o.endCard && typeof o.endCard === 'object' ? (o.endCard as Record<string, unknown>) : null
  if (e && e.on === true) {
    let logoUrl: string | undefined
    if (e.logo !== false) {
      const { data } = await supabaseAdmin.from('business_profiles').select('logo_url').eq('user_id', userId).maybeSingle()
      if (typeof data?.logo_url === 'string' && /^https:\/\//.test(data.logo_url)) logoUrl = data.logo_url
    }
    const line1 = str(e.line1, 60), line2 = str(e.line2, 80)
    if (line1 || line2 || logoUrl) out.endCard = { line1, line2, logoUrl, color: hex(e.color, '#111111'), seconds: 2.5 }
  }
  const c = o.cover && typeof o.cover === 'object' ? (o.cover as Record<string, unknown>) : null
  if (c && c.on === true) out.cover = { time: Math.max(0, Math.min(3600, Number(c.time) || 0)), text: str(c.text, 90) }
  return out
}

export async function POST(req: NextRequest) {
  try {
    const authed = await getAuthedUser(req)
    if (!authed) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const userId = authed.userId

    const rl = await rateLimit(`render:${userId}`, 30, 60000)
    if (!rl.allowed) return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 })

    const { clipPaths, musicPath, voiceovers, originalVolume, musicVolume, musicStart, captionScript, musicUrl: directMusicUrl, musicTrackId, clipTrims, clipSettings, clipTexts, outputOrientation, resolution, cutDeadSpace, steady, polish: rawPolish, captionStyle, captionTextOnly, customCaptions, customCaptionStyle, overlay: rawOverlay, overlays: rawOverlays, madeWithBadge, appearance: rawAppearance, perClipTransitions, ideaSource, ideaId, ideaTitle, ideaCaption, ideaTags, editorState, replacesRenderId, speechClipIndices: rawSpeechIndices } = await req.json()

    if (!clipPaths || clipPaths.length === 0) {
      return NextResponse.json({ error: 'No clips provided' }, { status: 400 })
    }

    for (const path of clipPaths) {
      if (!isOwnPath(path, userId)) {
        return NextResponse.json({ error: 'Invalid clip path' }, { status: 403 })
      }
    }
    if (musicPath && !isOwnPath(musicPath, userId)) {
      return NextResponse.json({ error: 'Invalid music path' }, { status: 403 })
    }
    const voiceoverList: { path: string; start: number; duration: number; volume?: number }[] = Array.isArray(voiceovers) ? voiceovers.slice(0, 30) : []
    for (const v of voiceoverList) {
      if (!v || !isOwnPath(v.path, userId)) {
        return NextResponse.json({ error: 'Invalid voiceover path' }, { status: 403 })
      }
    }

    const plan = await getPlan(userId)

    if (resolution != null && resolution !== 'high' && resolution !== 'low' && resolution !== '4k') {
      return NextResponse.json({ error: 'Unknown video quality.' }, { status: 400 })
    }
    if (resolution === '4k' && plan !== 'top') {
      return NextResponse.json({ error: '4K export is only available on the Pro plan. Basic includes 1080p.' }, { status: 403 })
    }

    // Free plan: 60s total lifetime render time across all accounts with same email
    const FREE_CAP_SECONDS = 60
    if (plan === 'free') {
      // Get all user IDs sharing this email
      const { data: userRecord } = await supabaseAdmin.auth.admin.getUserById(userId)
      const email = userRecord?.user?.email
      const allUserIds = [userId]
      if (email) (await userIdsForEmail(supabaseAdmin, email)).forEach((id) => { if (!allUserIds.includes(id)) allUserIds.push(id) })
      const { data: allRenders } = await supabaseAdmin
        .from('renders')
        .select('duration_seconds')
        .in('user_id', allUserIds)
      const usedSeconds = (allRenders || []).reduce((sum: number, r: { duration_seconds: number | null }) => sum + (r.duration_seconds || 0), 0)
      if (usedSeconds >= FREE_CAP_SECONDS) {
        return NextResponse.json({ error: 'You have used your free 60 seconds of render time. Upgrade to create more videos.' }, { status: 403 })
      }
    }

    const capMin = plan === 'top' ? PREMIUM_CAP_MIN : plan === 'mid' ? PRO_CAP_MIN : BASIC_CAP_MIN
    const monthStart = getMonthStartISO()
    const { data: monthRenders } = plan !== 'free' ? await supabaseAdmin
      .from('renders')
      .select('duration_seconds')
      .eq('user_id', userId)
      .gte('created_at', monthStart) : { data: [] }

    const usedSeconds = (monthRenders || []).reduce((sum: number, r: { duration_seconds: number | null }) => sum + (r.duration_seconds || 0), 0)
    if (plan !== 'free' && usedSeconds / 60 >= capMin) {
      return NextResponse.json(
        { error: `You've used your ${capMin} minutes of render time for this month. Upgrade for more render time.` },
        { status: 403 }
      )
    }

    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
    const { count: globalDailyRenders } = await supabaseAdmin
      .from('renders')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', dayStart.toISOString())
    if ((globalDailyRenders || 0) >= 500) {
      return NextResponse.json({ error: 'Daily render limit reached. Please try again tomorrow.' }, { status: 429 })
    }

    const signedUrls: string[] = []
    for (const p of clipPaths) {
      const { data, error } = await supabaseAdmin.storage.from('video-uploads').createSignedUrl(p, 21600)
      if (error || !data) return NextResponse.json({ error: 'Failed to sign clip URLs' }, { status: 500 })
      signedUrls.push(data.signedUrl)
    }

    const signedVoiceovers: { url: string; start: number; duration: number; volume: number }[] = []
    for (const v of voiceoverList) {
      const { data: voData, error: voError } = await supabaseAdmin.storage.from('video-uploads').createSignedUrl(v.path, 21600)
      if (!voError && voData) signedVoiceovers.push({ url: voData.signedUrl, start: Math.max(0, Number(v.start) || 0), duration: Math.max(0, Number(v.duration) || 0), volume: (Number.isFinite(Number(v.volume)) ? Math.min(100, Math.max(0, Number(v.volume))) : 100) / 100 })
    }
    // A track from the music library. Soundstripe tracks are looked up here by id so the file is fresh and full quality.
    // Any other direct link must be one of the tracks Reelezy hosts itself.
    let musicUrl: string | null = null
    if (typeof musicTrackId === 'string' && musicTrackId && soundstripeOn()) {
      const { data: who } = await supabaseAdmin.auth.admin.getUserById(userId)
      if (!who.user?.app_metadata?.soundstripe_terms_accepted_at) {
        return NextResponse.json({ error: 'Please agree to the music terms in the music library first.' }, { status: 403 })
      }
      const song = await songForRender(musicTrackId)
      if (!song) return NextResponse.json({ error: 'Could not get that music track. Please pick it again.' }, { status: 502 })
      musicUrl = song.url
    } else if (typeof directMusicUrl === 'string' && directMusicUrl.startsWith(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/music-library/`) && !directMusicUrl.includes('..')) {
      musicUrl = directMusicUrl
    }
    if (!musicUrl && musicPath) {
      const { data, error } = await supabaseAdmin.storage.from('video-uploads').createSignedUrl(musicPath, 21600)
      if (!error && data) musicUrl = data.signedUrl
    }

    // Optional image or video laid over the finished video. Only files in this person's own folder are allowed.
    // Up to six of them, drawn in order so the last one sits on top.
    type OverlayInfo = { url: string; kind: 'image' | 'video'; x: number; y: number; size: number; start: number; end: number | null; cl: number; cr: number; ct: number; cb: number }
    const overlayInfos: OverlayInfo[] = []
    const rawList: unknown[] = Array.isArray(rawOverlays) ? rawOverlays.slice(0, 6) : rawOverlay ? [rawOverlay] : []
    for (const item of rawList) {
      const ov = item as { path?: unknown; kind?: unknown; x?: unknown; y?: unknown; size?: unknown; start?: unknown; end?: unknown; cl?: unknown; cr?: unknown; ct?: unknown; cb?: unknown } | null
      if (!ov || typeof ov !== 'object' || typeof ov.path !== 'string') continue
      if (!isOwnPath(ov.path, userId)) {
        return NextResponse.json({ error: 'Invalid overlay path' }, { status: 403 })
      }
      const { data: ovData, error: ovError } = await supabaseAdmin.storage.from('video-uploads').createSignedUrl(ov.path, 21600)
      if (ovError || !ovData) return NextResponse.json({ error: 'Could not read an overlay file. Please add it again.' }, { status: 400 })
      const num = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d)
      overlayInfos.push({
        url: ovData.signedUrl,
        kind: ov.kind === 'video' ? 'video' : 'image',
        x: num(ov.x, 0, 1, 0.5),
        y: num(ov.y, 0, 1, 0.2),
        size: num(ov.size, 0.05, 1, 0.35),
        start: num(ov.start, 0, 36000, 0),
        end: ov.end === null || ov.end === undefined ? null : num(ov.end, 0, 36000, 36000),
        cl: num(ov.cl, 0, 0.45, 0),
        cr: num(ov.cr, 0, 0.45, 0),
        ct: num(ov.ct, 0, 0.45, 0),
        cb: num(ov.cb, 0, 0.45, 0),
      })
    }
    // The "Made with Reelezy" badge goes in the bottom right corner on every plan. Paying Basic and Pro accounts can remove it in the preview.
    // The Free plan and creator accounts cannot remove it. It is added last so it sits on top of everything else.
    const { data: creatorRow } = await supabaseAdmin.from('subscriptions').select('status, creator_until').eq('user_id', userId).maybeSingle()
    // Finishing touches: cleaner voice, music ducking, filler words cut, wide clips reframed, ending card, cover, 4:5 copy
    const polishInfo = await cleanPolishInput(rawPolish, userId)

    const badgeLocked = plan === 'free' || creatorActive(creatorRow)
    const badgeOn = badgeLocked || madeWithBadge !== false
    if (badgeOn) {
      const site = (process.env.NEXT_PUBLIC_SITE_URL || new URL(req.url).origin).replace(/\/$/, '')
      if (/^https:\/\//i.test(site)) {
        const spot = BADGE_SPOT[outputOrientation === 'landscape' ? 'landscape' : 'portrait']
        overlayInfos.push({ url: `${site}${BADGE_SRC}`, kind: 'image', x: spot.x, y: spot.y, size: spot.size, start: 0, end: null, cl: 0, cr: 0, ct: 0, cb: 0 })
      }
    }

    // The 'appearance' look (skin smoothing, low light lift and a colour look) applies to every clip
    const apNum = (v: unknown) => (Number.isFinite(Number(v)) ? Math.min(100, Math.max(0, Math.round(Number(v)))) : 0)
    const apRaw = rawAppearance && typeof rawAppearance === 'object' ? (rawAppearance as { touchUp?: unknown; light?: unknown; look?: unknown }) : null
    const apLook = apRaw && ['warm', 'cool', 'vivid', 'soft', 'bw'].includes(String(apRaw.look)) ? String(apRaw.look) : undefined
    const cleanAppearance = (raw: unknown) => {
      const a = raw && typeof raw === 'object' ? (raw as { touchUp?: unknown; light?: unknown; look?: unknown }) : null
      const look = a && ['warm', 'cool', 'vivid', 'soft', 'bw'].includes(String(a.look)) ? String(a.look) : undefined
      return a && (apNum(a.touchUp) > 0 || apNum(a.light) > 0 || look) ? { touchUp: apNum(a.touchUp), light: apNum(a.light), look } : undefined
    }
    const appearanceInfo = apRaw && (apNum(apRaw.touchUp) > 0 || apNum(apRaw.light) > 0 || apLook)
      ? { touchUp: apNum(apRaw.touchUp), light: apNum(apRaw.light), look: apLook }
      : undefined

    const trims: ClipTrim[] = Array.isArray(clipTrims) ? clipTrims : []
    const settings: ClipSetting[] = Array.isArray(clipSettings) ? clipSettings : []

    const texts: unknown[] = Array.isArray(clipTexts) ? clipTexts : []
    const clips = signedUrls.map((src, i) => {
      const trim = trims[i] || {}
      const setting = settings[i] || {}
      const trimStart = trim.trimStart ?? 0
      const durationInSeconds =
        typeof trim.trimLength === 'number' && trim.trimLength > 0
          ? trim.trimLength
          : typeof trim.duration === 'number' && trim.duration > 0
          ? Math.max(0.1, trim.duration - trimStart)
          : 5

      return {
        src,
        trimStart: trimStart > 0 ? trimStart : undefined,
        trimLength: trim.trimLength,
        duration: trim.duration,
        volume: setting.muted ? 0 : typeof setting.volume === 'number' && Number.isFinite(setting.volume) ? Math.min(1, Math.max(0, setting.volume)) : 1,
        speed: typeof setting.speed === 'number' && setting.speed >= 0.25 && setting.speed <= 8 ? setting.speed : undefined,
        fit: setting.fit,
        filter: setting.filter !== 'none' ? setting.filter : undefined,
        // A look chosen for this clip wins over the one for every clip
        appearance: setting.appearance && typeof setting.appearance === 'object' ? cleanAppearance(setting.appearance) : appearanceInfo,
        rotate: setting.rotate,
        flipH: setting.flipH,
        flipV: setting.flipV,
        letterbox: setting.letterbox,
        // How a landscape clip fills a portrait video: crop (follow the person), blur (blurred bars) or bars
        landscape: setting.letterbox && ['crop', 'blur', 'bars'].includes(String(setting.landscape)) ? setting.landscape : undefined,
        // The part of the picture the person kept (shares of width and height). The render server checks it again.
        crop: setting.crop && typeof setting.crop === 'object' && [setting.crop.x, setting.crop.y, setting.crop.w, setting.crop.h].every((v) => typeof v === 'number' && Number.isFinite(v))
          ? { x: Number(setting.crop.x), y: Number(setting.crop.y), w: Number(setting.crop.w), h: Number(setting.crop.h) }
          : undefined,
        // Where the clip was moved and zoomed to on the preview
        place: setting.place && typeof setting.place === 'object' && [setting.place.x, setting.place.y, setting.place.s].every((v) => typeof v === 'number' && Number.isFinite(v))
          ? { x: Number(setting.place.x), y: Number(setting.place.y), s: Number(setting.place.s) }
          : undefined,
        durationInSeconds,
        transition: Array.isArray(perClipTransitions) ? (perClipTransitions[i] || 'none') : 'none',
        captionTexts: Array.isArray(texts[i]) ? (texts[i] as unknown[]).filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim().slice(0, 140)).slice(0, 4) : undefined,
      }
    })

    // Insert DB row FIRST so we have the renderId to pass to the render server
    const { data: renderRow, error: dbError } = await supabaseAdmin
      .from('renders')
      .insert({
        user_id: userId,
        shotstack_render_id: 'pending',
        status: 'queued',
        clip_paths: clipPaths,
        caption_style: null,
        idea_id: ideaId || null,
        title: ideaTitle || null,
        caption: ideaCaption || null,
        tags: ideaTags || null,
      })
      .select()
      .single()

    if (dbError) return NextResponse.json({ error: 'Failed to save render record' }, { status: 500 })

    // Remember whether this render came from a script, a premade idea or a plain upload.
    // Best-effort: ignored if the `source` column has not been added yet.
    if (['idea', 'script', 'upload'].includes(ideaSource)) {
      await supabaseAdmin.from('renders').update({ source: ideaSource }).eq('id', renderRow.id)
    }

    // Keep everything needed to open this video in the editor again (the Edit button in Publish).
    // Best-effort: ignored if the `project` column has not been added yet (supabase/render_versions.sql).
    {
      const editor = editorState && typeof editorState === 'object' && JSON.stringify(editorState).length < 60000 ? editorState : null
      const project = {
        v: 1, clipPaths, clipTrims, clipSettings, clipTexts, speechClipIndices: rawSpeechIndices, voiceovers, musicPath: musicPath || null,
        musicUrl: typeof directMusicUrl === 'string' ? directMusicUrl : null, musicTrackId: typeof musicTrackId === 'string' ? musicTrackId : null,
        musicStart, originalVolume, musicVolume, captionStyle: captionStyle || null, captionTextOnly: !!captionTextOnly,
        captionScript: typeof captionScript === 'string' ? captionScript.slice(0, 8000) : null, customCaptions: Array.isArray(customCaptions) ? customCaptions : [],
        customCaptionStyle: customCaptionStyle || null, overlays: Array.isArray(rawOverlays) ? rawOverlays : rawOverlay ? [rawOverlay] : [],
        appearance: rawAppearance || null, madeWithBadge: badgeOn, resolution, cutDeadSpace: !!cutDeadSpace, steady: steady === true, polish: polishInfo,
        outputOrientation: outputOrientation || null, ideaId: ideaId || null, ideaSource: ideaSource || null, editor,
      }
      const { error: projErr } = await supabaseAdmin.from('renders').update({ project }).eq('id', renderRow.id)
      if (projErr && !/project/.test(projErr.message)) console.error('saving project failed:', projErr.message)
    }

    // Made by editing a video from Publish: it becomes the newest version of that video, keeping its title,
    // description and hashtags (with any changes made to them in Publish)
    if (typeof replacesRenderId === 'string' && /^[0-9a-f-]{36}$/i.test(replacesRenderId)) {
      const { data: old } = await supabaseAdmin.from('renders').select('*').eq('id', replacesRenderId).eq('user_id', userId).maybeSingle()
      if (old) {
        await supabaseAdmin.from('renders').update({ title: old.title ?? null, caption: old.caption ?? null, tags: old.tags ?? null, idea_id: old.idea_id ?? null }).eq('id', renderRow.id)
        if (old.source) await supabaseAdmin.from('renders').update({ source: old.source }).eq('id', renderRow.id)
        const { error: verErr } = await supabaseAdmin.from('renders').update({ version_of: old.version_of || old.id }).eq('id', renderRow.id)
        if (verErr && !/version_of/.test(verErr.message)) console.error('linking version failed:', verErr.message)
      }
    }

    // Calculate free plan quota (across all accounts with same email)
    let overQuota = false
    if (plan === 'free') {
      const { data: userRecord2 } = await supabaseAdmin.auth.admin.getUserById(userId)
      const email2 = userRecord2?.user?.email
      const allUserIds2 = [userId]
      if (email2) (await userIdsForEmail(supabaseAdmin, email2)).forEach((id) => { if (!allUserIds2.includes(id)) allUserIds2.push(id) })
      const { data: allRenders2 } = await supabaseAdmin.from('renders').select('duration_seconds').in('user_id', allUserIds2)
      const totalUsed = (allRenders2 || []).reduce((sum: number, r: { duration_seconds: number | null }) => sum + (r.duration_seconds || 0), 0)
      overQuota = totalUsed >= 60
    }

    // Mark over_quota in DB so frontend can block download
    if (overQuota) {
      await supabaseAdmin.from('renders').update({ over_quota: true }).eq('id', renderRow.id)
    }

    // Captions the user typed on the timeline: text, when it shows and where it sits (kept small and plain)
    const num01 = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d)
    const cleanCaptions = (Array.isArray(customCaptions) ? customCaptions : []).slice(0, 30).flatMap((c: { text?: unknown; start?: unknown; end?: unknown; x?: unknown; y?: unknown; font?: unknown; size?: unknown; color?: unknown; bg?: unknown; w?: unknown; bold?: unknown; italic?: unknown; underline?: unknown }) => {
      const text = typeof c?.text === 'string' ? c.text.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140) : ''
      const start = Number(c?.start)
      const end = Number(c?.end)
      if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return []
      const hex = (v: unknown) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : undefined)
      const size = typeof c?.size === 'number' && Number.isFinite(c.size) ? Math.min(200, Math.max(16, c.size)) : undefined
      const font = typeof c?.font === 'string' ? c.font.slice(0, 40) : undefined
      // bg: a colour, or null for no background even when the shared look has one
      const bg = c?.bg === null ? null : hex(c?.bg)
      // The width of the caption box as a share of the frame, and the person's bold / italic / underline choices (left out when not chosen)
      const w = typeof c?.w === 'number' && Number.isFinite(c.w) ? Math.min(1, Math.max(0.1, c.w)) : undefined
      const flag = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
      return [{ text, start: Math.max(0, start), end: Math.min(3600, end), x: num01(c?.x, 0.5), y: num01(c?.y, 0.7), w, font, size, color: hex(c?.color), bold: flag(c?.bold), italic: flag(c?.italic), underline: flag(c?.underline), ...(bg !== undefined ? { bg } : {}) }]
    })
    const capStyle = customCaptionStyle && typeof customCaptionStyle === 'object' ? customCaptionStyle : {}
    // Call render server with the real renderId
    const renderServerUrl = process.env.RENDER_SERVER_URL!
    const renderRes = await fetch(`${renderServerUrl}/renders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.RENDER_SERVER_SECRET!,
      },
      body: JSON.stringify({
        clips,
        musicSrc: musicUrl || undefined,
        voiceovers: signedVoiceovers.length > 0 ? signedVoiceovers : undefined,
        originalVolume: typeof originalVolume === 'number' && Number.isFinite(originalVolume) ? Math.min(100, Math.max(0, originalVolume)) / 100 : undefined,
        musicVolume: typeof musicVolume === 'number' && Number.isFinite(musicVolume) ? Math.min(100, Math.max(0, musicVolume)) / 100 : undefined,
        // Where the music starts in the video (seconds). Below 0 skips the start of the song.
        musicStart: typeof musicStart === 'number' && Number.isFinite(musicStart) && musicStart !== 0 ? Math.min(3600, Math.max(-3600, musicStart)) : undefined,
        // The script that was read out, so captions can use it alongside what was heard
        captionScript: typeof captionScript === 'string' && captionScript.trim() ? captionScript.slice(0, 8000) : undefined,
        outputOrientation,
        resolution,
        cutDeadSpace: cutDeadSpace === true,
        steady: steady === true,
        polish: polishInfo,
        captionStyle: captionStyle || null,
        captionTextOnly: captionTextOnly === true,
        // The first is also sent on its own so a server that has not updated yet still shows it
        overlay: overlayInfos[0],
        overlays: overlayInfos.length > 0 ? overlayInfos : undefined,
        customCaptions: cleanCaptions.length > 0 ? {
          items: cleanCaptions,
          style: {
            fontFamily: typeof capStyle.fontFamily === 'string' ? capStyle.fontFamily.slice(0, 40) : undefined,
            size: Number.isFinite(Number(capStyle.size)) ? Math.min(200, Math.max(16, Number(capStyle.size))) : undefined,
            color: typeof capStyle.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(capStyle.color) ? capStyle.color : undefined,
            borderColor: typeof capStyle.borderColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(capStyle.borderColor) ? capStyle.borderColor : undefined,
            backgroundColor: typeof capStyle.backgroundColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(capStyle.backgroundColor) ? capStyle.backgroundColor : undefined,
            bold: typeof capStyle.bold === 'boolean' ? capStyle.bold : undefined,
            italic: capStyle.italic === true ? true : undefined,
            underline: capStyle.underline === true ? true : undefined,
          },
        } : undefined,
        userId,
        renderId: renderRow.id,
        watermark: plan === 'free',
        callbackUrl: process.env.NEXT_PUBLIC_SITE_URL ? `${process.env.NEXT_PUBLIC_SITE_URL}/api/render-callback` : undefined,
      }),
    })

    if (!renderRes.ok) {
      const err = await renderRes.json()
      console.error('Render server error:', err)
      return NextResponse.json({ error: 'Render request failed' }, { status: 500 })
    }

    const { jobId } = await renderRes.json()

    // Update the row with the real job ID
    await supabaseAdmin
      .from('renders')
      .update({ shotstack_render_id: jobId })
      .eq('id', renderRow.id)

    return NextResponse.json({ renderId: renderRow.id, shotstackRenderId: jobId })
  } catch (error) {
    console.error('render-video error:', error instanceof Error ? error.message : 'Unknown error')
    return NextResponse.json({ error: 'Failed to start render' }, { status: 500 })
  }
}
