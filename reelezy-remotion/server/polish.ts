import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { transcribeVideo, type WordTimestamp } from './transcribe';
import { resolveFontFile, wrapText } from './text-style';
import type { Segment } from './cut-silence';

// Finishing touches for a video: cleaner voice, filler words cut, an ending card, a cover image and a 4:5 copy
// for feeds. Each one is optional and never stops the video being made if it fails.

const execFileAsync = promisify(execFile);
const FFMPEG_PATH = process.env.FFMPEG_PATH || `${process.env.HOME}/bin/ffmpeg`;
const tmpDir = path.resolve('tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

const tmpFile = (ext: string) => path.join(tmpDir, `${randomUUID()}.${ext}`);
const remove = (p: string) => () => { try { fs.unlinkSync(p); } catch {} };

export type EndCard = { line1?: string; line2?: string; color?: string; logoUrl?: string; seconds?: number };
export type Cover = { time?: number; text?: string };
export type Polish = {
  cleanVoice?: boolean;
  duckMusic?: boolean;
  cutFillers?: boolean;
  reframe?: boolean;
  feedCopy?: boolean;
  endCard?: EndCard;
  cover?: Cover;
};

const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Checks the options sent by the website
export function cleanPolish(raw: unknown): Polish {
  if (!raw || typeof raw !== 'object') return {};
  const o = raw as Record<string, unknown>;
  const out: Polish = {
    cleanVoice: o.cleanVoice === true,
    duckMusic: o.duckMusic === true,
    cutFillers: o.cutFillers === true,
    reframe: o.reframe === true,
    feedCopy: o.feedCopy === true,
  };
  if (o.endCard && typeof o.endCard === 'object') {
    const e = o.endCard as Record<string, unknown>;
    const line1 = text(e.line1, 60), line2 = text(e.line2, 80);
    const logoUrl = typeof e.logoUrl === 'string' && /^https:\/\//.test(e.logoUrl) ? e.logoUrl : undefined;
    if (line1 || line2 || logoUrl) {
      out.endCard = { line1, line2, logoUrl, color: isHex(e.color) ? e.color : '#111111', seconds: Math.min(5, Math.max(1.5, Number(e.seconds) || 2.5)) };
    }
  }
  if (o.cover && typeof o.cover === 'object') {
    const c = o.cover as Record<string, unknown>;
    const t = Number(c.time);
    out.cover = { time: Number.isFinite(t) && t >= 0 ? Math.min(3600, t) : 1, text: text(c.text, 90) };
  }
  return out;
}

// ---------- Voice ----------

// Cuts rumble below 80Hz and the steady hiss, hum and wind noise under the voice. Goes on each clip's sound.
// Gentle on purpose: strong noise removal (it was nr=14 with noise tracking) made voices sound muffled and underwater.
// This only takes off low rumble and a light layer of steady background hiss, and leaves the voice itself alone.
export const VOICE_CLEAN = 'highpass=f=70,afftdn=nr=6:nf=-50:tn=0';

// Brings the whole video to the loudness Instagram and TikTok expect, so it is not much quieter or louder than
// the videos around it in the feed
export async function evenLoudness(input: string): Promise<{ outputPath: string; cleanup: () => void } | null> {
  const out = tmpFile('mp4');
  try {
    await execFileAsync(FFMPEG_PATH, ['-y', '-v', 'error', '-i', input, '-map', '0:v', '-map', '0:a', '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-ar', '48000', '-c:a', 'aac', '-b:a', '320k', '-b:a', '192k', '-movflags', '+faststart', out], { timeout: 5 * 60 * 1000 });
    return { outputPath: out, cleanup: remove(out) };
  } catch (e) {
    console.warn('Loudness step skipped:', e instanceof Error ? e.message.slice(0, 200) : e);
    remove(out)();
    return null;
  }
}

// ---------- Filler words ----------

// Words that are only "um", "uh", "er" and so on. "like" and "so" are left alone: they are often real words.
const FILLER = /^(u+[mh]+|u+h+m+|e+r+m*|e+h+|a+h+|h+m+|m+h*m+)$/i;
// Speech-to-text tidies fillers away unless the example text it is given has them in
const FILLER_PROMPT = 'Um, so, uh, I was, um, thinking. Uh, yeah. Er, hmm, okay, um, here we go.';

// The stretches of a clip to cut so its "um"s and "uh"s disappear. Times are in the clip's own seconds.
export async function findFillers(clipPath: string): Promise<Segment[]> {
  let words: WordTimestamp[];
  try {
    words = await transcribeVideo(clipPath, FILLER_PROMPT);
  } catch (e) {
    console.warn('Filler check skipped:', e instanceof Error ? e.message.slice(0, 200) : e);
    return [];
  }
  const cuts: Segment[] = [];
  words.forEach((w, i) => {
    const bare = w.word.replace(/[^a-z]/gi, '');
    if (!bare || !FILLER.test(bare)) return;
    if (!(w.end > w.start) || w.end - w.start > 1.5) return;
    const prevEnd = i > 0 ? words[i - 1].end : 0;
    const nextStart = i < words.length - 1 ? words[i + 1].start : w.end + 0.2;
    // A little either side, without touching the words around it
    const start = Math.max(prevEnd, w.start - 0.04);
    const end = Math.min(nextStart, w.end + 0.06);
    if (end - start > 0.08) cuts.push({ start, end });
  });
  if (cuts.length) console.info(`Cutting ${cuts.length} filler word(s)`);
  return cuts;
}

// ---------- Ending card ----------

async function download(url: string, ext: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const out = tmpFile(ext);
    fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
    return out;
  } catch { return null; }
}

// White text on dark colours and near black text on light ones
function inkFor(bg: string): string {
  const n = parseInt(bg.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#111111' : '#FFFFFF';
}

// drawtext reads the words from a file, so nothing typed can break the filter. One drawtext per line, each
// centred on its own (older ffmpeg cannot centre several lines in one go).
function textLayer(lines: string[], fontFile: string | null, size: number, color: string, top: number, extra = ''): { filter: string; files: string[] } {
  const font = fontFile ? `:fontfile='${fontFile}'` : '';
  const files: string[] = [];
  const parts = lines.map((line, i) => {
    const file = tmpFile('txt');
    fs.writeFileSync(file, line);
    files.push(file);
    return `drawtext=textfile='${file}'${font}:fontsize=${size}:fontcolor=${color}:x=(w-text_w)/2:y=${Math.round(top + i * size * 1.25)}${extra}`;
  });
  return { filter: parts.join(','), files };
}

// A short card for the end of the video: brand colour, logo, a call to action and a handle or website.
// Made as its own clip with silence, so it joins the video like any other clip and the music carries on under it.
export async function makeEndCard(card: EndCard, W: number, H: number): Promise<{ path: string; seconds: number; cleanup: () => void } | null> {
  const cleanups: (() => void)[] = [];
  const out = tmpFile('mp4');
  cleanups.push(remove(out));
  try {
    const bg = card.color || '#111111';
    const ink = inkFor(bg);
    const seconds = card.seconds || 2.5;
    const bold = resolveFontFile('Sans Bold', { bold: true });
    const regular = resolveFontFile('Sans', { bold: false });
    const s = W / 1080;
    const logo = card.logoUrl ? await download(card.logoUrl, 'img') : null;
    if (logo) cleanups.push(remove(logo));

    const big = Math.round(84 * s), small = Math.round(46 * s);
    const l1 = card.line1 ? wrapText(bold, card.line1, big, W * 0.84, 3) : [];
    const l2 = card.line2 ? wrapText(regular, card.line2, small, W * 0.84, 2) : [];
    // Stack: logo, big line, small line, centred as a group
    const logoH = logo ? Math.round(H * 0.16) : 0;
    const gap = Math.round(48 * s);
    const h1 = l1.length ? l1.length * big * 1.25 : 0;
    const h2 = l2.length ? l2.length * small * 1.25 : 0;
    const total = logoH + (logoH && (h1 || h2) ? gap : 0) + h1 + (h1 && h2 ? gap * 0.6 : 0) + h2;
    let y = Math.round((H - total) / 2);

    const inputs = ['-f', 'lavfi', '-i', `color=c=0x${bg.slice(1)}:s=${W}x${H}:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo`];
    const chain: string[] = [];
    let last = '[0:v]';
    if (logo) {
      inputs.push('-i', logo);
      chain.push(`[2:v]scale=-1:${logoH}:force_original_aspect_ratio=decrease,scale='min(iw,${Math.round(W * 0.6)})':-1,format=rgba[lg]`);
      chain.push(`${last}[lg]overlay=x=(W-w)/2:y=${y}[v1]`);
      last = '[v1]';
      y += logoH + (h1 || h2 ? gap : 0);
    }
    const layers: string[] = [];
    if (l1.length) {
      const t = textLayer(l1, bold, big, ink, y);
      t.files.forEach((f) => cleanups.push(remove(f))); layers.push(t.filter);
      y += Math.round(h1 + (h2 ? gap * 0.6 : 0));
    }
    if (l2.length) {
      const t = textLayer(l2, regular, small, ink, y);
      t.files.forEach((f) => cleanups.push(remove(f))); layers.push(t.filter);
    }
    layers.push(`fade=t=in:st=0:d=0.25`, 'format=yuv420p');
    chain.push(`${last}${layers.join(',')}[vout]`);

    await execFileAsync(FFMPEG_PATH, ['-y', '-v', 'error', ...inputs, '-filter_complex', chain.join(';'), '-map', '[vout]', '-map', '1:a', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], { timeout: 2 * 60 * 1000 });
    // Everything but the card itself
    cleanups.slice(1).forEach((c) => c());
    return { path: out, seconds, cleanup: remove(out) };
  } catch (e) {
    console.warn('Ending card skipped:', e instanceof Error ? e.message.slice(0, 300) : e);
    cleanups.forEach((c) => c());
    return null;
  }
}

// ---------- Cover image ----------

// A still from the finished video at the chosen moment, with the hook written large across it
export async function makeCover(video: string, cover: Cover, duration: number, W: number, H: number): Promise<{ path: string; cleanup: () => void } | null> {
  const out = tmpFile('jpg');
  const cleanups: (() => void)[] = [];
  try {
    const t = Math.min(Math.max(0, cover.time ?? 1), Math.max(0, duration - 0.15));
    const filters: string[] = [];
    if (cover.text) {
      const s = W / 1080;
      const size = Math.round(96 * s);
      const font = resolveFontFile('Sans Bold', { bold: true });
      const lines = wrapText(font, cover.text, size, W * 0.82, 4);
      const block = lines.length * size * 1.25;
      // A soft dark band behind the words so they read on any picture
      filters.push(`drawbox=x=0:y=${Math.round(H * 0.42 - block / 2 - 60 * s)}:w=iw:h=${Math.round(block + 120 * s)}:color=black@0.45:t=fill`);
      const layer = textLayer(lines, font, size, '#FFFFFF', Math.round(H * 0.42 - block / 2), `:borderw=${Math.max(2, Math.round(4 * s))}:bordercolor=black@0.6`);
      layer.files.forEach((f) => cleanups.push(remove(f)));
      filters.push(layer.filter);
    }
    const args = ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', video, '-frames:v', '1'];
    if (filters.length) args.push('-vf', filters.join(','));
    args.push('-q:v', '3', out);
    await execFileAsync(FFMPEG_PATH, args, { timeout: 60 * 1000 });
    cleanups.forEach((c) => c());
    return { path: out, cleanup: remove(out) };
  } catch (e) {
    console.warn('Cover skipped:', e instanceof Error ? e.message.slice(0, 300) : e);
    cleanups.forEach((c) => c());
    remove(out)();
    return null;
  }
}

// ---------- 4:5 copy for feeds ----------

// The middle of a 9:16 video at 4:5, the shape Facebook and Instagram feeds show best.
export async function makeFeedCopy(video: string, W: number, H: number): Promise<{ path: string; cleanup: () => void } | null> {
  if (W >= H) return null;
  const out = tmpFile('mp4');
  try {
    const ch = Math.round((W * 5) / 4 / 2) * 2;
    await execFileAsync(FFMPEG_PATH, ['-y', '-v', 'error', '-i', video, '-vf', `crop=${W}:${ch}:0:(ih-${ch})/2`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', out], { timeout: 10 * 60 * 1000 });
    return { path: out, cleanup: remove(out) };
  } catch (e) {
    console.warn('Feed copy skipped:', e instanceof Error ? e.message.slice(0, 300) : e);
    remove(out)();
    return null;
  }
}

// ---------- Music ducking ----------

// The music is pushed down while there is speech in `speech`, and comes back up in the gaps
export const duckFilter = (music: string, speech: string, out: string) =>
  `${music}${speech}sidechaincompress=threshold=0.025:ratio=8:attack=20:release=450:makeup=1${out}`;
