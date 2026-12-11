import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';

// Turns a wide clip into a full screen portrait one that follows the person, instead of a small picture with
// black bars. Faces are found by reframe.py (OpenCV), then smoothed so the crop glides rather than jumps.

const execFileAsync = promisify(execFile);
const FFMPEG_PATH = process.env.FFMPEG_PATH || `${process.env.HOME}/bin/ffmpeg`;

const script = [path.join(__dirname, 'reframe.py'), path.join(__dirname, '../../server/reframe.py')].find((p) => fs.existsSync(p));

// Smooths the face positions: the median of nearby points, so a stray detection does not jerk the crop
function smooth(points: [number, number][], every: number): [number, number][] {
  if (points.length === 0) return [];
  const end = points[points.length - 1][0];
  const out: [number, number][] = [];
  for (let t = 0; t <= end + 0.001; t += every) {
    const near = points.filter(([pt]) => Math.abs(pt - t) <= every * 1.5).map(([, x]) => x).sort((a, b) => a - b);
    if (near.length === 0) continue;
    out.push([t, near[Math.floor(near.length / 2)]]);
  }
  // Ignore small moves, so the crop holds still while the person stays roughly in place
  const held: [number, number][] = [];
  for (const p of out) {
    const prev = held[held.length - 1];
    held.push(prev && Math.abs(prev[1] - p[1]) < 0.04 ? [p[0], prev[1]] : p);
  }
  return held;
}

// The crop filter for a wide clip (put before scaling), or null when no face was found. The crop is the
// portrait shape of the output, as tall as the clip, sliding sideways to keep the face in the middle.
export async function reframeFilter(input: string, outW: number, outH: number, trimStart?: number, trimLength?: number): Promise<string | null> {
  if (!script || outW >= outH) return null;
  try {
    const { stdout } = await execFileAsync('python3', [script, FFMPEG_PATH, input, String(trimStart || 0), String(trimLength || 0)], { timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
    const pts: [number, number][] = JSON.parse(stdout.trim().split('\n').pop() || '{}').points || [];
    const every = Math.max(0.5, (pts.length ? pts[pts.length - 1][0] : 0) / 40);
    const keys = smooth(pts, every);
    if (keys.length === 0) return null;
    // Crop width as a share of the clip's width, worked out by ffmpeg from the clip's real size
    const cw = `trunc(ih*${(outW / outH).toFixed(5)}/2)*2`;
    // Face position at time t: straight lines between the key points (nested ifs, as ffmpeg has no lookup)
    let expr = keys[keys.length - 1][1].toFixed(4);
    for (let i = keys.length - 2; i >= 0; i--) {
      const [t0, x0] = keys[i], [t1, x1] = keys[i + 1];
      const lerp = `(${x0.toFixed(4)}+(${(x1 - x0).toFixed(4)})*(t-${t0.toFixed(2)})/${(t1 - t0).toFixed(2)})`;
      expr = `if(lt(t,${t1.toFixed(2)}),${lerp},${expr})`;
    }
    if (keys[0][0] > 0) expr = `if(lt(t,${keys[0][0].toFixed(2)}),${keys[0][1].toFixed(4)},${expr})`;
    // Commas inside the expression must be escaped inside a filter chain
    const x = `max(0,min(iw-${cw},iw*(${expr})-${cw}/2))`.replace(/,/g, '\\,');
    console.info(`Reframing wide clip to follow the face (${keys.length} points)`);
    return `crop=${cw.replace(/,/g, '\\,')}:ih:${x}:0`;
  } catch (e) {
    console.warn('Reframe skipped:', e instanceof Error ? e.message.slice(0, 300) : e);
    return null;
  }
}
