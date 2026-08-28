import { useState } from 'react'
import type { ContextMessageNode } from '@deepseek-ai/dsh-client-runtime/client'
import type { ImageAttachmentRef, VideoAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { DisclosureRow, IconBrowseOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import { ImageGallery, type ImageLoader, VideoGallery, type VideoLoader } from '@deepseek-ai/dsh-client-ui-attachment'
import { messageImageLabels, messageVideoLabels } from '../image-labels.ts'
import { contextBody } from './ContextBody.tsx'
import css from './ContextInjectionRow.module.css'

/** Props for the logged non-user message presentation. */
export interface ContextInjectionRowProps {
  content: ContextMessageNode['content']
  source: ContextMessageNode['source']
  /** Role and producer name projected from the durable source. */
  provenance: ContextMessageNode['provenance']
  /** Producer-declared information form; null renders the opaque body. */
  form: ContextMessageNode['form']
  /** Session-authorized image loader for inline image blocks. */
  loadImage?: ImageLoader
  /** Session-authorized video loader for inline video blocks. */
  loadVideo?: VideoLoader
  /** The owning view's locale seat, passed down as a plain prop. */
  t: ChatViewSlotProps['t']
}

/**
 * Render logged context with the Tool calls disclosure chrome from Figma.
 *
 * The header names the role the context plays and, beside it, the producer the
 * durable source identifies, so a reader can tell an injected skill catalog
 * from a workspace instruction file or a recalled session without expanding.
 * The expanded body follows the producer-declared form; an absent or unknown
 * form renders the opaque body.
 * @param props - Durable content, its projected producer role/name and form, and the locale seat.
 * @returns A collapsed context row with a bounded, form-specific body.
 */
export function ContextInjectionRow({ content, source, provenance, form, loadImage, loadVideo, t }: ContextInjectionRowProps) {
  const [open, setOpen] = useState(false)
  // Media blocks render inline (always visible) rather than inside the folded
  // body: a tool like read_image / show_video defers a media block as a
  // plugin-source context message, and the reader must see the media, not a
  // JSON dump of its ref.
  const images = content
    .filter((block): block is { type: 'image'; attachment: ImageAttachmentRef } => block.type === 'image')
    .map(block => ({ attachment: block.attachment }))
  const videos = content
    .filter((block): block is { type: 'video'; attachment: VideoAttachmentRef } => block.type === 'video')
    .map(block => ({ attachment: block.attachment }))
  const textContent = content.filter(block => block.type !== 'image' && block.type !== 'video')
  const imageLoader = loadImage ?? (() => Promise.reject(new Error(t('image.serviceUnavailable'))))
  const videoLoader = loadVideo ?? (() => Promise.reject(new Error(t('video.serviceUnavailable'))))
  // Resolved rather than declared: a form whose fields are unreadable renders
  // the opaque body, and the marker must say what the row actually shows.
  const { rendered, summary, body } = contextBody(form, { content: textContent, source, t })

  return (
    <>
      {images.length > 0 && (
        <ImageGallery images={images} load={imageLoader} align="start" labels={messageImageLabels(t)} />
      )}
      {videos.length > 0 && (
        <VideoGallery videos={videos} load={videoLoader} align="start" labels={messageVideoLabels(t)} />
      )}
      <DisclosureRow
        className={css.root}
        icon={<IconBrowseOutline16 size={14} />}
        chevronClassName={css.chevron}
        title={t(provenance.role === 'recall' ? 'message.contextRecall' : 'message.contextInjection')}
        collapsedContent={provenance.label === null ? undefined : (
          /* ToolRow's separator shape: an aria-hidden dot, so the accessible name
             stays the two readable parts and the two disclosure rows expose one
             name shape. A source that names no producer drops the dot with it. */
          <>
            <span className={css.sep} aria-hidden />
            <span className={css.source} data-context-source>{provenance.label}</span>
            {summary !== null && (
              <>
                <span className={css.sep} aria-hidden />
                <span className={css.summary} data-context-summary>{summary}</span>
              </>
            )}
          </>
        )}
        keepContentWhenOpen
        open={open}
        expandable
        expandOnRowClick
        onToggle={() => { setOpen(value => !value) }}
      >
        <div className={css.body} data-context-injection-body data-context-form={rendered ?? undefined}>
          {body}
        </div>
      </DisclosureRow>
    </>
  )
}
