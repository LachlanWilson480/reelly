import { Upload } from 'tus-js-client'
import { supabase } from '@/lib/supabase'

// Big files (phone videos) go up in 6MB pieces that pick up where they left off if the signal drops, instead of
// one long request that has to start again from nothing. Small files still go up in one go.
const PIECE = 6 * 1024 * 1024

export async function uploadToStorage(
  bucket: string,
  path: string,
  file: Blob,
  opts: { contentType?: string; upsert?: boolean; onProgress?: (fraction: number) => void } = {},
): Promise<{ error: { message: string } | null; path: string }> {
  const contentType = opts.contentType || file.type || 'application/octet-stream'
  if (file.size <= PIECE) {
    const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType, upsert: opts.upsert })
    return { error: error ? { message: error.message } : null, path }
  }
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return { error: { message: 'You are signed out. Sign in again and retry.' }, path }
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '')
  return new Promise((resolve) => {
    const up = new Upload(file, {
      endpoint: `${base}/storage/v1/upload/resumable`,
      retryDelays: [0, 1000, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${token}`, 'x-upsert': opts.upsert ? 'true' : 'false' },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: bucket, objectName: path, contentType, cacheControl: '3600' },
      chunkSize: PIECE,
      onProgress: (sent, total) => { if (total > 0) opts.onProgress?.(sent / total) },
      onError: (err) => {
        const body = (err as { originalResponse?: { getBody?: () => string } }).originalResponse?.getBody?.() || ''
        const tooBig = /maximum allowed size|too large|413/i.test(body + ' ' + err.message)
        resolve({ error: { message: tooBig ? 'This clip is bigger than your storage allows. Try a shorter clip.' : (/failed to fetch|load failed|network/i.test(err.message) ? 'Load failed' : err.message) }, path })
      },
      onSuccess: () => resolve({ error: null, path }),
    })
    // Carry on from an earlier try of the same file if there was one
    up.findPreviousUploads().then((prev) => { if (prev.length) up.resumeFromPreviousUpload(prev[0]); up.start() }).catch(() => up.start())
  })
}
