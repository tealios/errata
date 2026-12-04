import type { ModelMessage, TextPart, ImagePart } from 'ai'
import { loadImageParts } from './storage'

export interface MessageWithImages {
  role: 'user' | 'assistant'
  content: string
  images?: string[]
}

export interface ImageAttachOptions {
  dataDir: string
  storyId: string
  /** Whether the target model accepts image input. */
  supportsImages: boolean
  /** Replaces the default note shown to a model that can't view the images. */
  unseenNote?: string
}

function unseenNote(count: number): string {
  return `[${count} image${count === 1 ? '' : 's'} attached here, but the current model cannot view images.]`
}

/**
 * Build the user content for one turn: text plus image parts, or text plus a
 * note when the model can't see images (so it doesn't pretend it did).
 */
export async function buildUserContent(
  text: string,
  imageIds: string[] | undefined,
  opts: ImageAttachOptions,
): Promise<string | Array<TextPart | ImagePart>> {
  if (!imageIds || imageIds.length === 0) return text
  if (!opts.supportsImages) {
    return text.trim() ? `${text}\n\n${unseenNote(imageIds.length)}` : unseenNote(imageIds.length)
  }
  const images = await loadImageParts(opts.dataDir, opts.storyId, imageIds)
  if (images.length === 0) return text
  const parts: Array<TextPart | ImagePart> = []
  if (text.trim()) parts.push({ type: 'text', text })
  parts.push(...images)
  return parts
}

/** Turn a stored transcript into model messages, inlining images on user turns. */
export async function toModelMessagesWithImages(
  messages: MessageWithImages[],
  opts: ImageAttachOptions,
): Promise<ModelMessage[]> {
  const out: ModelMessage[] = []
  for (const message of messages) {
    if (message.role === 'user') {
      out.push({ role: 'user', content: await buildUserContent(message.content, message.images, opts) })
    } else {
      out.push({ role: 'assistant', content: message.content })
    }
  }
  return out
}

/**
 * Append images to the last user message of an already-compiled prompt
 * (generation path). Keeps existing text parts, including cache markers.
 */
export async function appendImagesToLastUserMessage(
  messages: ModelMessage[],
  imageIds: string[] | undefined,
  opts: ImageAttachOptions,
): Promise<ModelMessage[]> {
  if (!imageIds || imageIds.length === 0) return messages
  let idx = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { idx = i; break }
  }
  if (idx === -1) return messages

  const target = messages[idx] as Extract<ModelMessage, { role: 'user' }>
  const existing: Array<TextPart | ImagePart> = typeof target.content === 'string'
    ? [{ type: 'text', text: target.content }]
    : (target.content.filter(p => p.type === 'text' || p.type === 'image') as Array<TextPart | ImagePart>)

  let extra: Array<TextPart | ImagePart>
  if (!opts.supportsImages) {
    extra = [{ type: 'text', text: opts.unseenNote ?? unseenNote(imageIds.length) }]
  } else {
    const images = await loadImageParts(opts.dataDir, opts.storyId, imageIds)
    if (images.length === 0) return messages
    extra = [
      { type: 'text', text: `[The author attached ${images.length} reference image${images.length === 1 ? '' : 's'}.]` },
      ...images,
    ]
  }

  const next = messages.slice()
  next[idx] = { ...target, content: [...existing, ...extra] }
  return next
}
