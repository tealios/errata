/**
 * Image drafts: what the studio drew that nobody has kept or thrown away yet.
 *
 * One JSON file per batch, images beside it as plain files so listing drafts
 * never drags megabytes of base64 around. Lives at
 * `data/stories/<storyId>/image-drafts/`, outside timelines: a draft isn't
 * story content until it's kept.
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { writeJsonAtomic } from '../fs-utils'
import { parseImageDataUrl } from '../attachments/storage'
import type { GeneratedImage } from './openrouter'

export type ImageKind = 'scene' | 'portrait' | 'sheet' | 'location' | 'object' | 'free'
export const IMAGE_KINDS: ImageKind[] = ['scene', 'portrait', 'sheet', 'location', 'object', 'free']

export interface DraftImage {
  key: string
  file: string
  mediaType: string
  /** Image fragment id, once kept. */
  keptAs?: string
  /** Fragment it was attached to when kept; absent = Media only. */
  attachedTo?: string
}

export interface DraftBatchInput {
  /** The fragment the image is for; null = no subject. */
  subjectId: string | null
  kind: ImageKind
  mode: 'guided' | 'freeform'
  /** The brief, without the house style. */
  prompt: string
  /** What the model received. */
  sentPrompt: string
  styled: boolean
  applyStyle: boolean
  guidance?: string
  modelId: string
  aspectRatio?: string
  count: number
  referenceIds: string[]
  cost?: number
}

export interface DraftBatch extends DraftBatchInput {
  id: string
  createdAt: string
  images: DraftImage[]
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
const SAFE_ID = /^[a-z0-9-]+$/i

function draftsDir(dataDir: string, storyId: string) {
  return join(dataDir, 'stories', storyId, 'image-drafts')
}

function batchPath(dataDir: string, storyId: string, batchId: string) {
  return join(draftsDir(dataDir, storyId), `${batchId}.json`)
}

async function readBatch(dataDir: string, storyId: string, batchId: string): Promise<DraftBatch | null> {
  if (!SAFE_ID.test(batchId)) return null
  try {
    return JSON.parse(await readFile(batchPath(dataDir, storyId, batchId), 'utf8')) as DraftBatch
  } catch {
    return null
  }
}

export async function saveDraftBatch(
  dataDir: string,
  storyId: string,
  input: DraftBatchInput,
  images: GeneratedImage[],
): Promise<DraftBatch> {
  const dir = draftsDir(dataDir, storyId)
  await mkdir(dir, { recursive: true })
  const createdAt = new Date().toISOString()
  const id = `draft-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
  const saved: DraftImage[] = []
  for (const [i, img] of images.entries()) {
    const parsed = parseImageDataUrl(img.dataUrl)
    if (!parsed) continue
    const key = `${i + 1}`
    const file = `${id}-${key}.${EXT[parsed.mediaType] ?? 'png'}`
    await writeFile(join(dir, file), parsed.bytes)
    saved.push({ key, file, mediaType: parsed.mediaType })
  }
  const batch: DraftBatch = { ...input, id, createdAt, images: saved }
  await writeJsonAtomic(batchPath(dataDir, storyId, id), batch)
  return batch
}

export async function listDraftBatches(dataDir: string, storyId: string): Promise<DraftBatch[]> {
  const dir = draftsDir(dataDir, storyId)
  if (!existsSync(dir)) return []
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json'))
  const batches = await Promise.all(names.map((n) => readBatch(dataDir, storyId, n.slice(0, -5))))
  return batches
    .filter((b): b is DraftBatch => !!b)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
}

export async function getDraftBatch(dataDir: string, storyId: string, batchId: string): Promise<DraftBatch | null> {
  return readBatch(dataDir, storyId, batchId)
}

export async function readDraftImage(
  dataDir: string,
  storyId: string,
  batchId: string,
  key: string,
): Promise<{ bytes: Uint8Array; mediaType: string; dataUrl: string } | null> {
  const batch = await readBatch(dataDir, storyId, batchId)
  const image = batch?.images.find((i) => i.key === key)
  if (!image) return null
  try {
    const bytes = new Uint8Array(await readFile(join(draftsDir(dataDir, storyId), image.file)))
    return { bytes, mediaType: image.mediaType, dataUrl: `data:${image.mediaType};base64,${Buffer.from(bytes).toString('base64')}` }
  } catch {
    return null
  }
}

export async function markDraftKept(
  dataDir: string,
  storyId: string,
  batchId: string,
  key: string,
  kept: { fragmentId: string; attachedTo?: string },
): Promise<DraftBatch | null> {
  const batch = await readBatch(dataDir, storyId, batchId)
  if (!batch || !batch.images.some((i) => i.key === key)) return null
  const next: DraftBatch = {
    ...batch,
    images: batch.images.map((i) =>
      i.key === key
        ? { key: i.key, file: i.file, mediaType: i.mediaType, keptAs: kept.fragmentId, ...(kept.attachedTo ? { attachedTo: kept.attachedTo } : {}) }
        : i),
  }
  await writeJsonAtomic(batchPath(dataDir, storyId, batchId), next)
  return next
}

export async function deleteDraftBatch(dataDir: string, storyId: string, batchId: string): Promise<boolean> {
  const batch = await readBatch(dataDir, storyId, batchId)
  if (!batch) return false
  const dir = draftsDir(dataDir, storyId)
  await Promise.all(batch.images.map((i) => rm(join(dir, i.file), { force: true })))
  await rm(batchPath(dataDir, storyId, batchId), { force: true })
  return true
}
