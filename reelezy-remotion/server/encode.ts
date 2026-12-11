// How videos are encoded during a render. Each step (convert, trim, join, captions, overlays) used to compress at the
// slow "fast" setting, five or so times in a row, which on the render server takes over three minutes per minute of
// video for every step. Now the steps in between save at the quickest setting with very high quality (bigger files, but
// they only live on the server for a moment), and the video is compressed properly once, at the end.
export const isBig = (w: number, h: number) => Math.max(w, h) >= 3840;

export function midVideo(w = 1080, h = 1920): string[] {
  return ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', isBig(w, h) ? '18' : '15', '-pix_fmt', 'yuv420p'];
}

export function finalVideo(crf: number, w: number, h: number): string[] {
  const big = isBig(w, h);
  const args = ['-c:v', 'libx264', '-preset', big ? 'superfast' : 'veryfast', '-crf', String(Math.max(16, crf - 2)), '-pix_fmt', 'yuv420p'];
  if (big) args.push('-maxrate', '16M', '-bufsize', '32M');
  return args;
}
