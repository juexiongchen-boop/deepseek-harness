/** Durable attachment vocabulary. @module @deepseek-ai/dsh-attachment/types */

import type { AttachmentId } from './brand.ts'

export type { AttachmentId } from './brand.ts'

/** Raster image formats accepted by the version-one attachment path. */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** Durable, serializable metadata for one immutable image object. */
export interface ImageAttachmentRef {
  /** Opaque storage identifier; never a filesystem path or bearer URL. */
  attachmentId: AttachmentId
  /** Media type verified from the stored bytes. */
  mediaType: ImageMediaType
  /** Exact encoded byte length. */
  bytes: number
  /** Intrinsic encoded width in pixels. */
  width: number
  /** Intrinsic encoded height in pixels. */
  height: number
  /** Optional display name stripped of local path information. */
  name?: string
}

/** Deployment-resolved limits used by upload admission and request buffering. */
export interface ImageAttachmentLimits {
  maxImageBytes: number
  maxImagesPerMessage: number
  maxMessageImageBytes: number
  maxImagePixels: number
  mediaTypes: readonly ImageMediaType[]
}

/** Request to validate and durably commit one image. */
export interface SaveImageAttachment {
  data: Uint8Array
  /** Caller-declared media type, checked against fully decoded bytes. */
  mediaType: ImageMediaType
  /** Optional browser/provider display name; it is never interpreted as a path. */
  name?: string
}

/** Stored image bytes returned after reference and digest verification. */
export interface StoredImageAttachment {
  ref: ImageAttachmentRef
  data: Uint8Array
}

/** Browser-playable video formats accepted by the version-one video attachment path. */
export type VideoMediaType = 'video/mp4' | 'video/webm' | 'video/quicktime'

/**
 * Durable, serializable metadata for one immutable video object. Intrinsic
 * display fields are optional: an audio-only container or a probe tool that is
 * absent from the host discloses none, and the browser derives them from the
 * loaded element instead.
 */
export interface VideoAttachmentRef {
  /** Opaque storage identifier; never a filesystem path or bearer URL. */
  attachmentId: AttachmentId
  /** Media type verified from the stored bytes. */
  mediaType: VideoMediaType
  /** Exact encoded byte length. */
  bytes: number
  /** Intrinsic encoded width in pixels, when the container discloses it. */
  width?: number
  /** Intrinsic encoded height in pixels, when the container discloses it. */
  height?: number
  /** Primary video track duration in milliseconds, when the container discloses it. */
  durationMs?: number
  /** Optional display name stripped of local path information. */
  name?: string
}

/** Deployment-resolved limits used by upload admission and request buffering. */
export interface VideoAttachmentLimits {
  maxVideoBytes: number
  maxVideosPerMessage: number
  maxMessageVideoBytes: number
  mediaTypes: readonly VideoMediaType[]
}

/** Request to validate and durably commit one video. */
export interface SaveVideoAttachment {
  data: Uint8Array
  /** Caller-declared media type, checked against the container bytes. */
  mediaType: VideoMediaType
  /** Optional browser/provider display name; it is never interpreted as a path. */
  name?: string
}

/** Stored video bytes returned after reference and digest verification. */
export interface StoredVideoAttachment {
  ref: VideoAttachmentRef
  data: Uint8Array
}

/** Either durable media reference; consumers route on the `mediaType` prefix (`image/` vs `video/`). */
export type MediaAttachmentRef = ImageAttachmentRef | VideoAttachmentRef
