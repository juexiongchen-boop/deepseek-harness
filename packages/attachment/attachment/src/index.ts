/** Durable attachment storage seam (`ctx.attachments`). @module @deepseek-ai/dsh-attachment */

import { Context, Service } from '@deepseek-ai/cordis'
import type {
  ImageAttachmentLimits,
  ImageAttachmentRef,
  SaveImageAttachment,
  SaveVideoAttachment,
  StoredImageAttachment,
  StoredVideoAttachment,
  VideoAttachmentLimits,
  VideoAttachmentRef,
} from './types.ts'

import { AttachmentError } from './error.ts'

export { AttachmentId } from './brand.ts'
export { AttachmentError }
export type {
  AttachmentId as AttachmentIdType,
  ImageAttachmentLimits,
  ImageAttachmentRef,
  ImageMediaType,
  MediaAttachmentRef,
  SaveImageAttachment,
  SaveVideoAttachment,
  StoredImageAttachment,
  StoredVideoAttachment,
  VideoAttachmentLimits,
  VideoAttachmentRef,
  VideoMediaType,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    attachments: AttachmentStore
  }
}

/** Immutable binary attachment service. Implementations validate bytes before publishing a reference. */
export abstract class AttachmentStore extends Service {
  constructor(ctx: Context) {
    super(ctx, 'attachments')
  }

  /** Deployment-resolved image policy used by authoritative and fast-path validation. */
  abstract readonly imageLimits: ImageAttachmentLimits

  /**
   * Validate one image without persisting it.
   * Batch callers validate every member before saving any member.
   * @param input - encoded bytes, declared media type, and optional display name.
   * @returns completion after the encoded raster has been fully decoded.
   */
  abstract validateImage(input: SaveImageAttachment): Promise<void>

  /**
   * Validate and durably commit one image before its owning session event is appended.
   * @param input - encoded bytes, declared media type, and optional display name.
   * @returns a durable content-addressed reference.
   */
  abstract saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef>

  /**
   * Read one image and verify that bytes still match the recorded reference.
   * @param ref - durable reference from the session log.
   * @param signal - optional cancellation for backend read and verification work.
   * @returns the verified bytes and canonical reference.
   * @throws the signal reason when aborted, or a storage error when verification fails.
   */
  abstract readImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment>

  /**
   * Deployment-resolved video policy used by authoritative and fast-path validation.
   * Defaults to a disabled policy; video-capable stores override this.
   */
  readonly videoLimits: VideoAttachmentLimits = {
    maxVideoBytes: 0,
    maxVideosPerMessage: 0,
    maxMessageVideoBytes: 0,
    mediaTypes: [],
  }

  /**
   * Validate one video without persisting it. Default rejects; video-capable
   * stores override. Batch callers validate every member before saving any member.
   * @param input - encoded bytes, declared media type, and optional display name.
   * @returns completion after the container header has been inspected.
   */
  async validateVideo(input: SaveVideoAttachment): Promise<void> {
    throw new AttachmentError(
      `Video attachments are not supported by this attachment store (${input.mediaType}).`,
      'VIDEO_UNSUPPORTED',
    )
  }

  /**
   * Validate and durably commit one video before its owning session event is appended.
   * Default rejects; video-capable stores override.
   * @param input - encoded bytes, declared media type, and optional display name.
   * @returns a durable content-addressed reference.
   */
  async saveVideo(input: SaveVideoAttachment): Promise<VideoAttachmentRef> {
    throw new AttachmentError(
      `Video attachments are not supported by this attachment store (${input.mediaType}).`,
      'VIDEO_UNSUPPORTED',
    )
  }

  /**
   * Read one video and verify that bytes still match the recorded reference.
   * Default rejects; video-capable stores override.
   * @param ref - durable reference from the session log.
   * @param signal - optional cancellation for backend read and verification work.
   * @returns the verified bytes and canonical reference.
   * @throws the signal reason when aborted, or a storage error when verification fails.
   */
  async readVideo(ref: VideoAttachmentRef, signal?: AbortSignal): Promise<StoredVideoAttachment> {
    signal?.throwIfAborted()
    throw new AttachmentError(
      `Video attachments are not supported by this attachment store (${String(ref.attachmentId)}).`,
      'VIDEO_UNSUPPORTED',
    )
  }
}

export default AttachmentStore
