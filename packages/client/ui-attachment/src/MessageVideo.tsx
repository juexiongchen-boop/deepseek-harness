import { useCallback, useEffect, useMemo, useState } from 'react'
import type { VideoAttachmentRef } from '@deepseek-ai/dsh-attachment'
import css from './MessageVideo.module.css'

/** Loads a session-authorized durable video URL. */
export type VideoLoader = (attachment: VideoAttachmentRef) => Promise<string>

/** Message-video strings the owner resolves from its own locale namespace. */
export interface MessageVideoLabels {
  /** Fallback display name for an unnamed video. */
  video: string
  /** Accessible label for the video element; receives the display name. */
  play: (label: string) => string
  /** Loading placeholder shown until bytes resolve. */
  loading: string
  /** Retry-control label shown when the load fails. */
  loadFailed: string
}

/**
 * Display box for a lone video (DeepSeek Chat image rule, reused): long edge
 * 240px with the rendered aspect ratio clamped to [0.25, 4]. When the
 * container discloses no dimensions, a 16:9 box is assumed — the common
 * H.264/VP9 production ratio.
 */
function videoFit(attachment: VideoAttachmentRef): { width: number; height: number } {
  const ratio = attachment.width !== undefined && attachment.height !== undefined && attachment.height > 0
    ? Math.min(4, Math.max(0.25, attachment.width / attachment.height))
    : 16 / 9
  return ratio >= 1
    ? { width: 240, height: Math.round(240 / ratio) }
    : { width: Math.round(240 * ratio), height: 240 }
}

/**
 * Inline history renderer for one video with retryable loading and native
 * playback controls (`preload="metadata"` shows the first frame as a
 * thumbnail without fetching the whole file).
 *
 * @param props.attachment - the durable video reference to load and bound.
 * @param props.load - session-authorized URL loader.
 * @param props.labels - resolved strings (fallback name, play label, loading, retry).
 * @returns the bounded inline player, or the retry control on failure.
 */
export function MessageVideo({ attachment, load, labels }: {
  attachment: VideoAttachmentRef
  load: VideoLoader
  labels: MessageVideoLabels
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  // Retry re-arms the one load effect below, so every attempt — first load or
  // retry — runs under the same liveness guard and the same reset.
  const [attempt, setAttempt] = useState(0)
  const request = useCallback(() => { setAttempt(a => a + 1) }, [])
  const fit = useMemo(() => videoFit(attachment), [attachment])

  useEffect(() => {
    let live = true
    setError(false)
    setSrc(null)
    void load(attachment).then((url) => { if (live) setSrc(url) }).catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [attachment, load, attempt])

  const label = attachment.name ?? labels.video
  if (error) return <button type="button" className={css.error} onClick={request}>{labels.loadFailed}</button>
  return (
    <div className={css.frame} style={{ width: fit.width, height: fit.height }}>
      {src === null
        ? <span className={css.loading}>{labels.loading}</span>
        : (
          <video
            className={css.video}
            src={src}
            aria-label={labels.play(label)}
            controls
            preload="metadata"
            playsInline
          />
        )}
    </div>
  )
}

/** Wrapping video group shared by user and assistant history: each video
 * renders as a full inline player (videos do not tile into thumbnails). */
export function VideoGallery({ videos, load, align, labels }: {
  videos: readonly { attachment: VideoAttachmentRef }[]
  load: VideoLoader
  align: 'start' | 'end'
  labels: MessageVideoLabels
}) {
  if (videos.length === 0) return null
  return (
    <div className={css.gallery} data-align={align}>
      {videos.map((video, index) => (
        <MessageVideo key={`${video.attachment.attachmentId}:${index}`} {...video} load={load} labels={labels} />
      ))}
    </div>
  )
}
