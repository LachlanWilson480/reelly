import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

// Steadies shaky handheld clips. ffmpeg's vidstab works in two passes: the first watches how the picture moves
// from frame to frame, the second moves each frame back against the wobble while keeping deliberate pans, and
// zooms in just enough to hide the moving edges. A clip that was already steady comes out almost unchanged.

const execFileAsync = promisify(execFile);
const FFMPEG_PATH = process.env.FFMPEG_PATH || `${process.env.HOME}/bin/ffmpeg`;
const tmpDir = path.resolve('tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

let vidstab: Promise<boolean> | null = null;
function hasVidstab(): Promise<boolean> {
  if (!vidstab) {
    vidstab = execFileAsync(FFMPEG_PATH, ['-hide_banner', '-filters'], { maxBuffer: 8 * 1024 * 1024 })
      .then(({ stdout }) => /vidstabdetect/.test(stdout) && /vidstabtransform/.test(stdout))
      .catch(() => false);
  }
  return vidstab;
}

// How far the smoothing looks either side, in frames (about half a second at 30 frames a second)
const SMOOTHING = 15;

// Returns the ffmpeg filter that steadies this clip, to go first in its filter chain, or null if it cannot be
// steadied. trimStart and trimLength must match what the clip is cut to, so both passes see the same frames.
export async function steadyFilter(input: string, trimStart?: number, trimLength?: number): Promise<{ filter: string; cleanup: () => void } | null> {
  if (!(await hasVidstab())) {
    // Older ffmpeg without vidstab: a simpler one pass steadier
    return { filter: 'deshake=rx=32:ry=32:edge=mirror', cleanup: () => {} };
  }
  const trf = path.join(tmpDir, `${randomUUID()}.trf`);
  const cleanup = () => { try { fs.unlinkSync(trf); } catch {} };
  const args = ['-y', '-v', 'error'];
  if (trimStart && trimStart > 0) args.push('-ss', String(trimStart));
  if (trimLength && trimLength > 0) args.push('-t', String(trimLength));
  args.push('-i', input, '-an', '-vf', `vidstabdetect=shakiness=6:accuracy=9:stepsize=6:result=${trf}`, '-f', 'null', '-');
  try {
    await execFileAsync(FFMPEG_PATH, args, { timeout: 5 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
    if (!fs.existsSync(trf) || fs.statSync(trf).size === 0) { cleanup(); return null; }
  } catch (e) {
    console.warn('Steadying skipped:', e instanceof Error ? e.message.slice(0, 200) : 'unknown');
    cleanup();
    return null;
  }
  return {
    filter: `vidstabtransform=input=${trf}:smoothing=${SMOOTHING}:optzoom=1:zoomspeed=0.25:interpol=bicubic,unsharp=5:5:0.6:3:3:0.3`,
    cleanup,
  };
}
