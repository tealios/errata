/**
 * Attaching a generated illustration to a prose passage.
 *
 * Each kept image becomes an ordinary `image` fragment (so it is reusable,
 * exportable, and listed with the story's other images) and is linked to the
 * passage through `meta.visualRefs`. The first image ref is the passage's
 * cover plate; the rest show as its filmstrip.
 */

import { generateFragmentId } from '@/lib/fragment-ids'
import { createFragment, getFragment, updateFragment } from '../fragments/storage'
import type { Fragment } from '../fragments/schema'
import { parseImageDataUrl, MAX_ATTACHMENT_BYTES } from '../attachments/storage'
import { withKeyLock } from '../async-lock'

export type IllustrationMode = 'auto' | 'guided' | 'freeform'

export interface IllustrationMeta {
  prompt: string
  modelId: string
  mode: IllustrationMode
  aspectRatio?: string
  sourceFragmentId: string
  guidance?: string
  /** Image fragment ids sent as references for this image. */
  referenceIds?: string[]
}

/** Image payloads are larger than chat attachments; allow up to 20 MB. */
const MAX_ILLUSTRATION_BYTES = Math.max(MAX_ATTACHMENT_BYTES, 20 * 1024 * 1024)

export function appendImageRef(meta: Record<string, unknown>, imageId: string): Record<string, unknown> {
  const existing = Array.isArray(meta.visualRefs) ? (meta.visualRefs as unknown[]) : []
  const already = existing.some((r) => !!r && typeof r === 'object' && (r as { fragmentId?: unknown }).fragmentId === imageId)
  return already ? meta : { ...meta, visualRefs: [...existing, { fragmentId: imageId, kind: 'image' }] }
}

function illustrationName(passage: Fragment, prompt: string): string {
  // A few words from the brief read better in the image list than a bare id.
  const words = prompt.replace(/\s+/g, ' ').trim().split(' ').slice(0, 7).join(' ')
  const base = words ? words.replace(/[.,;:]+$/, '') : `Illustration for ${passage.id}`
  return base.length > 100 ? `${base.slice(0, 99)}…` : base
}

export async function attachIllustration(
  dataDir: string,
  storyId: string,
  dataUrl: string,
  info: IllustrationMeta,
): Promise<{ image: Fragment; passage: Fragment }> {
  const parsed = parseImageDataUrl(dataUrl)
  if (!parsed) throw new Error('Unsupported image data')
  if (parsed.bytes.length > MAX_ILLUSTRATION_BYTES) throw new Error('Image too large to attach')

  return withKeyLock(`fragment:${storyId}:${info.sourceFragmentId}`, async () => {
    const passage = await getFragment(dataDir, storyId, info.sourceFragmentId)
    if (!passage) throw new Error('Passage not found')

    const now = new Date().toISOString()
    const description = info.prompt.replace(/\s+/g, ' ').trim()
    const image: Fragment = {
      id: generateFragmentId('image'),
      type: 'image',
      name: illustrationName(passage, info.prompt),
      description: description.length > 250 ? `${description.slice(0, 249)}…` : description,
      content: dataUrl,
      tags: ['illustration'],
      refs: [],
      sticky: false,
      placement: 'user',
      createdAt: now,
      updatedAt: now,
      order: 0,
      meta: {
        illustration: {
          prompt: info.prompt,
          modelId: info.modelId,
          mode: info.mode,
          ...(info.aspectRatio ? { aspectRatio: info.aspectRatio } : {}),
          ...(info.guidance ? { guidance: info.guidance } : {}),
          ...(info.referenceIds?.length ? { referenceIds: info.referenceIds } : {}),
          sourceFragmentId: info.sourceFragmentId,
          createdAt: now,
        },
      },
      archived: false,
      version: 1,
      versions: [],
    }
    await createFragment(dataDir, storyId, image)

    const updated: Fragment = {
      ...passage,
      meta: appendImageRef(passage.meta ?? {}, image.id),
      updatedAt: now,
    }
    await updateFragment(dataDir, storyId, updated)
    return { image, passage: updated }
  })
}

// ── Studio keeps ───────────────────────────────────────

const KIND_LABEL: Record<string, string> = {
  scene: 'scene',
  portrait: 'portrait',
  sheet: 'character sheet',
  location: 'location',
  object: 'object',
  free: 'image',
}

export interface KeepImageInfo {
  prompt: string
  modelId: string
  mode: IllustrationMode
  kind: string
  aspectRatio?: string
  guidance?: string
  referenceIds?: string[]
  /** The fragment the image was drawn for. */
  subjectId?: string | null
  /** Where to link it; null = Media only. */
  attachTo?: string | null
  /** Put it first, making it the fragment's cover. */
  cover?: boolean
}

export function prependImageRef(meta: Record<string, unknown>, imageId: string): Record<string, unknown> {
  const existing = Array.isArray(meta.visualRefs) ? (meta.visualRefs as Array<{ fragmentId?: unknown }>) : []
  return { ...meta, visualRefs: [{ fragmentId: imageId, kind: 'image' }, ...existing.filter((r) => r?.fragmentId !== imageId)] }
}

/**
 * Save a studio image as an image fragment, optionally linked to any
 * fragment. Named for its subject and kind ("Mara Voss — portrait") so the
 * Media list reads like a contact sheet, not a pile of ids.
 */
export async function keepImage(
  dataDir: string,
  storyId: string,
  dataUrl: string,
  info: KeepImageInfo,
): Promise<{ image: Fragment; target: Fragment | null }> {
  const parsed = parseImageDataUrl(dataUrl)
  if (!parsed) throw new Error('Unsupported image data')
  if (parsed.bytes.length > MAX_ILLUSTRATION_BYTES) throw new Error('Image too large to keep')

  const subject = info.subjectId ? await getFragment(dataDir, storyId, info.subjectId) : null
  const targetId = info.attachTo ?? null
  if (targetId && !(await getFragment(dataDir, storyId, targetId))) throw new Error('Fragment to attach to not found')

  const now = new Date().toISOString()
  const description = info.prompt.replace(/\s+/g, ' ').trim()
  const label = KIND_LABEL[info.kind] ?? 'image'
  const name = subject
    ? `${subject.name || subject.id} — ${label}`.slice(0, 100)
    : illustrationName({ id: 'image' } as Fragment, info.prompt)
  const image: Fragment = {
    id: generateFragmentId('image'),
    type: 'image',
    name,
    description: description.length > 250 ? `${description.slice(0, 249)}…` : description,
    content: dataUrl,
    tags: ['illustration'],
    refs: [],
    sticky: false,
    placement: 'user',
    createdAt: now,
    updatedAt: now,
    order: 0,
    meta: {
      illustration: {
        prompt: info.prompt,
        modelId: info.modelId,
        mode: info.mode,
        kind: info.kind,
        ...(info.aspectRatio ? { aspectRatio: info.aspectRatio } : {}),
        ...(info.guidance ? { guidance: info.guidance } : {}),
        ...(info.referenceIds?.length ? { referenceIds: info.referenceIds } : {}),
        ...(info.subjectId ? { subjectId: info.subjectId, sourceFragmentId: info.subjectId } : {}),
        createdAt: now,
      },
    },
    archived: false,
    version: 1,
    versions: [],
  }
  await createFragment(dataDir, storyId, image)
  if (!targetId) return { image, target: null }

  return withKeyLock(`fragment:${storyId}:${targetId}`, async () => {
    const target = await getFragment(dataDir, storyId, targetId)
    if (!target) throw new Error('Fragment to attach to not found')
    const meta = target.meta ?? {}
    const updated: Fragment = {
      ...target,
      meta: info.cover ? prependImageRef(meta, image.id) : appendImageRef(meta, image.id),
      updatedAt: now,
    }
    await updateFragment(dataDir, storyId, updated)
    return { image, target: updated }
  })
}
