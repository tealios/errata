/**
 * Story-scoped image attachments for chat and generation input.
 *
 * Pasted images live as plain files under `data/stories/<storyId>/attachments/`
 * and are referenced from messages by id, so transcripts stay small JSON and
 * later turns can still hand the image back to a vision-capable model.
 * Attachments are story-level (not branch-level): a chat image is not story
 * content, and branching shouldn't duplicate or lose it.
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { ImagePart } from 'ai'

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

const EXT_BY_MEDIA_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const MEDIA_TYPE_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(EXT_BY_MEDIA_TYPE).map(([mt, ext]) => [ext, mt]),
)

export const SUPPORTED_IMAGE_TYPES = Object.keys(EXT_BY_MEDIA_TYPE)

const ID_PATTERN = /^att-[a-z0-9]{8,32}$/

export interface AttachmentInfo {
  id: string
  mediaType: string
  size: number
}

export function isAttachmentId(id: string): boolean {
  return ID_PATTERN.test(id)
}

function isSafeStoryId(storyId: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(storyId)
}

function attachmentsDir(dataDir: string, storyId: string): string {
  return join(dataDir, 'stories', storyId, 'attachments')
}

export function parseImageDataUrl(dataUrl: string): { mediaType: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const mediaType = match[1].toLowerCase()
  if (!EXT_BY_MEDIA_TYPE[mediaType]) return null
  return { mediaType, bytes: new Uint8Array(Buffer.from(match[2], 'base64')) }
}

export async function saveAttachment(dataDir: string, storyId: string, dataUrl: string): Promise<AttachmentInfo> {
  if (!isSafeStoryId(storyId)) throw new Error('Invalid story id')
  const parsed = parseImageDataUrl(dataUrl)
  if (!parsed) {
    throw new Error(`Unsupported image. Use one of: ${SUPPORTED_IMAGE_TYPES.join(', ')}`)
  }
  if (parsed.bytes.length === 0) throw new Error('Image is empty')
  if (parsed.bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Image too large (max ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB)`)
  }

  const id = `att-${randomBytes(8).toString('hex')}`
  const dir = attachmentsDir(dataDir, storyId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${id}.${EXT_BY_MEDIA_TYPE[parsed.mediaType]}`), parsed.bytes)
  return { id, mediaType: parsed.mediaType, size: parsed.bytes.length }
}

export async function readAttachment(
  dataDir: string,
  storyId: string,
  id: string,
): Promise<{ mediaType: string; bytes: Uint8Array } | null> {
  if (!isAttachmentId(id) || !isSafeStoryId(storyId)) return null
  const dir = attachmentsDir(dataDir, storyId)
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return null
  }
  const file = entries.find(name => name.startsWith(`${id}.`))
  if (!file) return null
  const mediaType = MEDIA_TYPE_BY_EXT[file.slice(id.length + 1)]
  if (!mediaType) return null
  const bytes = new Uint8Array(await readFile(join(dir, file)))
  return { mediaType, bytes }
}

/** Load attachments as AI SDK image parts. Missing ids are skipped. */
export async function loadImageParts(dataDir: string, storyId: string, ids: string[]): Promise<ImagePart[]> {
  const parts: ImagePart[] = []
  for (const id of ids) {
    const att = await readAttachment(dataDir, storyId, id)
    if (att) parts.push({ type: 'image', image: att.bytes, mediaType: att.mediaType })
  }
  return parts
}
