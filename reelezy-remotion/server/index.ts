import { cleanPolish } from "./polish";
import express from "express";
import cors from "cors";
import { makeRenderQueue } from "./render-queue";
import { extractAudio } from "./extract-audio";
import { cleanCrop, cleanPlace } from "./stitch-clips";
import path from "node:path";
import fs from "node:fs";

const { PORT = 3000, RENDER_SERVER_SECRET } = process.env;

type IncomingClip = {
  src: string;
  trimStart?: number;
  trimLength?: number;
  duration?: number;
  volume?: number;
  speed?: number;
  fit?: string;
  filter?: string;
  appearance?: { touchUp?: number; light?: number; look?: string };
  rotate?: number;
  flipH?: boolean;
  flipV?: boolean;
  letterbox?: boolean;
  landscape?: string;
  transition?: string;
  captionTexts?: unknown;
  crop?: unknown;
  place?: unknown;
};

function setupApp() {
  const app = express();
  if (!RENDER_SERVER_SECRET) console.error("RENDER_SERVER_SECRET is not set: all API requests will be rejected");
  const rendersDir = path.resolve("renders");
  const tmpDir = path.resolve("tmp");

  if (!fs.existsSync(rendersDir)) fs.mkdirSync(rendersDir, { recursive: true });
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  const queue = makeRenderQueue({
    port: Number(PORT),
    serveUrl: "",
    rendersDir,
  });

  app.use(cors({ origin: false }));
  app.use("/renders", express.static(rendersDir));
  app.use("/tmp", express.static(tmpDir));
  app.use(express.json({ limit: "10mb" }));

  app.use((req, res, next) => {
    if (req.path === "/health") return next();
    if (!RENDER_SERVER_SECRET || req.headers["x-api-key"] !== RENDER_SERVER_SECRET) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/renders", async (req, res) => {
    try {
      const { clips, musicSrc, voiceovers, originalVolume, musicVolume, musicStart, captionScript, outputOrientation, resolution, cutDeadSpace, steady, polish, captionStyle, captionTextOnly, customCaptions, overlay, overlays, userId, renderId, watermark, callbackUrl } = req.body;

      if (!Array.isArray(clips) || clips.length === 0) {
        res.status(400).json({ error: "clips array is required" });
        return;
      }

      const isLow = resolution === "low";
      const is4K = resolution === "4k";
      const crf = is4K ? 24 : isLow ? 32 : 28;
      const isLandscape = outputOrientation === "landscape";
      let outputWidth = isLandscape ? (is4K ? 3840 : isLow ? 960 : 1920) : (is4K ? 2160 : isLow ? 540 : 1080);
      let outputHeight = isLandscape ? (is4K ? 2160 : isLow ? 540 : 1080) : (is4K ? 3840 : isLow ? 960 : 1920);

      const mappedClips = (clips as IncomingClip[]).map((clip) => {
        const trimStart = clip.trimStart ?? 0;
        const clipSpeed = typeof clip.speed === "number" && clip.speed > 0 ? Math.min(8, Math.max(0.25, clip.speed)) : 1;
        // The clip lasts its trimmed length divided by its speed (slow-mo is longer, timelapse is shorter)
        const durationInSeconds =
          (typeof clip.trimLength === "number" && clip.trimLength > 0
            ? clip.trimLength
            : typeof clip.duration === "number" && clip.duration > 0
            ? Math.max(0.1, clip.duration - trimStart)
            : 5) / clipSpeed;

        return {
          src: clip.src,
          trimStart: trimStart > 0 ? trimStart : undefined,
          trimLength: clip.trimLength,
          durationInSeconds,
          volume: clip.volume,
          speed: clipSpeed !== 1 ? clipSpeed : undefined,
          fit: clip.fit,
          filter: clip.filter,
          appearance: clip.appearance && typeof clip.appearance === 'object'
            ? {
                touchUp: Math.min(100, Math.max(0, Number(clip.appearance.touchUp) || 0)),
                light: Math.min(100, Math.max(0, Number(clip.appearance.light) || 0)),
                look: ['warm', 'cool', 'vivid', 'soft', 'bw'].includes(String(clip.appearance.look)) ? String(clip.appearance.look) : undefined,
              }
            : undefined,
          rotate: clip.rotate,
          flipH: clip.flipH,
          flipV: clip.flipV,
          letterbox: clip.letterbox,
          landscape: clip.landscape === 'crop' || clip.landscape === 'blur' ? (clip.landscape as 'crop' | 'blur') : undefined,
          crop: cleanCrop(clip.crop), place: cleanPlace(clip.place),
          transition: clip.transition,
          captionTexts: Array.isArray(clip.captionTexts) ? (clip.captionTexts as unknown[]).filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim().slice(0, 140)).slice(0, 4) : undefined,
        };
      });

      // Normalize captionStyle
      let normalizedCaptionStyle = null;
      if (captionStyle) {
        if (typeof captionStyle === 'string') {
          normalizedCaptionStyle = { preset: captionStyle };
        } else if (typeof captionStyle === 'object' && captionStyle.preset) {
          normalizedCaptionStyle = {
            preset: captionStyle.preset,
            fontFamily: captionStyle.custom?.font?.family,
            fontSize: captionStyle.custom?.font?.size,
            bold: typeof captionStyle.custom?.font?.bold === "boolean" ? captionStyle.custom.font.bold : undefined,
            italic: captionStyle.custom?.font?.italic === true ? true : undefined,
            underline: captionStyle.custom?.font?.underline === true ? true : undefined,
            color: captionStyle.custom?.font?.color,
            position: captionStyle.custom?.position,
            borderColor: captionStyle.custom?.borderColor,
            backgroundColor: captionStyle.custom?.backgroundColor,
            layers: captionStyle.layers && typeof captionStyle.layers === 'object' ? captionStyle.layers : undefined,
          };
        }
      }

      const jobId = queue.createJob({
        clips: mappedClips,
        musicSrc,
        voiceovers: Array.isArray(voiceovers)
          ? voiceovers
              .filter((v: { url?: unknown }) => v && typeof v.url === 'string' && v.url)
              .slice(0, 30)
              .map((v: { url: string; start?: unknown; duration?: unknown; volume?: unknown }) => ({ url: v.url, start: Math.max(0, Number(v.start) || 0), duration: Math.max(0, Number(v.duration) || 0), volume: Number.isFinite(Number(v.volume)) ? Math.min(1, Math.max(0, Number(v.volume))) : 1 }))
          : undefined,
        originalVolume: typeof originalVolume === 'number' && Number.isFinite(originalVolume) ? Math.min(1, Math.max(0, originalVolume)) : undefined,
        musicVolume: typeof musicVolume === 'number' && Number.isFinite(musicVolume) ? Math.min(1, Math.max(0, musicVolume)) : undefined,
        musicStart: typeof musicStart === 'number' && Number.isFinite(musicStart) ? Math.min(3600, Math.max(-3600, musicStart)) : undefined,
        captionScript: typeof captionScript === 'string' && captionScript.trim() ? captionScript.slice(0, 8000) : undefined,
        outputWidth,
        outputHeight,
        cutDeadSpace: cutDeadSpace === true,
        steady: steady === true,
        polish: cleanPolish(polish),
        crf,
        captionStyle: normalizedCaptionStyle,
        captionTextOnly: captionTextOnly === true,
        customCaptions: customCaptions && Array.isArray(customCaptions.items) && customCaptions.items.length > 0
          ? {
              items: customCaptions.items.slice(0, 30)
                .filter((c: { text?: unknown; start?: unknown; end?: unknown }) => c && typeof c.text === 'string' && Number.isFinite(Number(c.start)) && Number.isFinite(Number(c.end)))
                .map((c: { text: string; start: unknown; end: unknown; x?: unknown; y?: unknown }) => ({ text: c.text.slice(0, 140), start: Number(c.start), end: Number(c.end), x: Number.isFinite(Number(c.x)) ? Number(c.x) : 0.5, y: Number.isFinite(Number(c.y)) ? Number(c.y) : 0.7 })),
              style: customCaptions.style && typeof customCaptions.style === 'object' ? customCaptions.style : {},
            }
          : undefined,
        overlays: (Array.isArray(overlays) ? overlays : overlay ? [overlay] : [])
          .slice(0, 6)
          .filter((o: { url?: unknown; kind?: unknown }) => o && typeof o.url === 'string' && o.url.startsWith('https://') && (o.kind === 'image' || o.kind === 'video'))
          .map((o: { url: string; kind: 'image' | 'video'; x?: unknown; y?: unknown; size?: unknown; start?: unknown; end?: unknown; cl?: unknown; cr?: unknown; ct?: unknown; cb?: unknown }) => ({
            url: o.url,
            kind: o.kind,
            x: Math.min(1, Math.max(0, Number.isFinite(Number(o.x)) ? Number(o.x) : 0.5)),
            y: Math.min(1, Math.max(0, Number.isFinite(Number(o.y)) ? Number(o.y) : 0.2)),
            size: Math.min(1, Math.max(0.05, Number(o.size) || 0.35)),
            start: Math.max(0, Number(o.start) || 0),
            end: o.end === null || o.end === undefined ? null : Math.max(0, Number(o.end) || 0),
            cl: Math.min(0.45, Math.max(0, Number(o.cl) || 0)),
            cr: Math.min(0.45, Math.max(0, Number(o.cr) || 0)),
            ct: Math.min(0.45, Math.max(0, Number(o.ct) || 0)),
            cb: Math.min(0.45, Math.max(0, Number(o.cb) || 0)),
          })),
        watermark: watermark === true,
        userId,
        renderId,
        callbackUrl: typeof callbackUrl === 'string' && callbackUrl.startsWith('https://') ? callbackUrl : undefined,
      });

      res.json({ jobId });
    } catch (err) {
      console.error("POST /renders error:", err);
      res.status(500).json({ error: "Failed to queue render" });
    }
  });

  app.get("/renders/:jobId", (req, res) => {
    const job = queue.jobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    const completed = job.status === "completed" ? job as { videoUrl: string; durationSeconds: number; coverUrl?: string; feedUrl?: string } : null;

    res.json({
      status: job.status === "completed" ? "done" : job.status,
      progress: job.status === "in-progress"
        ? Math.round((job as { progress: number }).progress)
        : job.status === "completed" ? 100
        : job.status === "queued" ? 10
        : 0,
      outputUrl: completed ? completed.videoUrl : null,
      durationSeconds: completed ? completed.durationSeconds : null,
      coverUrl: completed?.coverUrl ?? null,
      feedUrl: completed?.feedUrl ?? null,
      error: job.status === "failed" ? (job as { error: string }).error : null,
    });
  });

  app.delete("/renders/:jobId", (req, res) => {
    const job = queue.jobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    if (job.status !== "queued" && job.status !== "in-progress") {
      res.status(400).json({ error: "Job is not cancellable" });
      return;
    }
    job.cancel();
    res.json({ message: "Job cancelled" });
  });

  app.post("/extract-audio", async (req, res) => {
    try {
      const { videoUrl } = req.body;
      if (!videoUrl) {
        res.status(400).json({ error: "videoUrl is required" });
        return;
      }

      console.info(`Extracting audio from: ${videoUrl.split('?')[0]}`);
      const { buffer, cleanup } = await extractAudio(videoUrl);

      res.set('Content-Type', 'audio/mpeg');
      res.set('Content-Length', String(buffer.length));
      res.send(buffer);

      cleanup();
    } catch (err) {
      console.error("POST /extract-audio error:", err);
      res.status(500).json({ error: "Failed to extract audio" });
    }
  });

  return app;
}

import { ensureBrowser } from "@remotion/renderer";

const app = setupApp();

ensureBrowser().then(() => {
  app.listen(PORT, () => {
    console.info(`Render server running on port ${PORT}`);
  });
}).catch((err) => {
  console.error("Failed to ensure browser:", err);
  process.exit(1);
});
