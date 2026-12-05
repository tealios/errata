/**
 * Reference images for illustrations.
 *
 * Two sources: the story's own references (Settings → Image Generation, kept
 * as image fragment ids in `settings.imageReferences`) and images linked to
 * fragments through `meta.visualRefs` — character portraits, places, earlier
 * illustrations. Characters named in the passage with a portrait are the
 * default picks, so a likeness carries from image to image.
 */

import { getFragment, getStory, listFragments } from '../fragments/storage'
import type { Fragment } from '../fragments/schema'
import { parseVisualRefs, readImageUrl } from '@/lib/fragment-visuals'
import { charactersInPassage } from './prompt'

export interface ReferenceImage {
  id: string
  name: string
  url: string
}

export interface ReferenceSource {
  fragmentId: string
  name: string
  type: string
  images: ReferenceImage[]
}

export interface ReferenceCatalog {
  /** The story's own references, in their saved order. */
  story: ReferenceImage[]
  /** Image ids to pre-select for this passage: portraits of characters in it. */
  suggested: string[]
  /** Fragments with at least one usable image, characters first. */
  sources: ReferenceSource[]
}

export interface ResolvedReference {
  id: string
  url: string
  label: string
}

const STORY_LABEL = 'style reference'

function usableUrl(image: Fragment | undefined): string | null {
  if (!image || image.archived || (image.type !== 'image' && image.type !== 'icon')) return null
  // Server and client Fragment types differ only in optional fields readImageUrl ignores.
  const url = readImageUrl(image as unknown as Parameters<typeof readImageUrl>[0])
  return url && (url.startsWith('data:image/') || /^https?:\/\//.test(url)) ? url : null
}

interface Loaded {
  storyIds: string[]
  images: Map<string, Fragment>
  owners: Fragment[]
}

async function load(dataDir: string, storyId: string): Promise<Loaded> {
  const story = await getStory(dataDir, storyId)
  if (!story) throw new Error('Story not found')
  const all = await listFragments(dataDir, storyId)
  const images = new Map(all.filter((f) => f.type === 'image').map((f) => [f.id, f]))
  const owners = all.filter((f) => !f.archived && f.type !== 'image' && f.type !== 'icon')
  return { storyIds: story.settings.imageReferences ?? [], images, owners }
}

function imagesOf(fragment: Fragment, images: Map<string, Fragment>): ReferenceImage[] {
  const out: ReferenceImage[] = []
  for (const ref of parseVisualRefs(fragment.meta)) {
    if (ref.kind !== 'image') continue
    const image = images.get(ref.fragmentId)
    const url = usableUrl(image)
    if (image && url && !out.some((r) => r.id === image.id)) out.push({ id: image.id, name: image.name, url })
  }
  return out
}

function suggestionsFor(passage: Fragment | null, owners: Fragment[], images: Map<string, Fragment>): string[] {
  if (!passage) return []
  const characters = owners.filter((f) => f.type === 'character' && f.id !== passage.id)
  const ids: string[] = []
  // A character or place drawn again should look like itself: its own image leads.
  if (passage.type !== 'prose') {
    const own = imagesOf(passage, images)[0]
    if (own) ids.push(own.id)
  }
  for (const c of charactersInPassage(passage.content, characters)) {
    const first = imagesOf(c, images)[0]
    if (first && !ids.includes(first.id)) ids.push(first.id)
  }
  return ids
}

export async function loadReferenceCatalog(dataDir: string, storyId: string, passageId?: string): Promise<ReferenceCatalog> {
  const { storyIds, images, owners } = await load(dataDir, storyId)
  const story: ReferenceImage[] = []
  for (const id of storyIds) {
    const image = images.get(id)
    const url = usableUrl(image)
    if (image && url) story.push({ id, name: image.name, url })
  }

  const sources: ReferenceSource[] = owners
    .map((f) => ({ fragmentId: f.id, name: f.name, type: f.type, images: imagesOf(f, images) }))
    .filter((s) => s.images.length > 0)
    .sort((a, b) =>
      Number(b.type === 'character') - Number(a.type === 'character') || a.name.localeCompare(b.name))

  const passage = passageId ? await getFragment(dataDir, storyId, passageId) : null
  return { story, suggested: suggestionsFor(passage, owners, images), sources }
}

/** What a run uses when nobody chose: passage characters, then story references. */
export async function defaultReferenceIds(dataDir: string, storyId: string, passageId: string | null): Promise<string[]> {
  const catalog = await loadReferenceCatalog(dataDir, storyId, passageId ?? undefined)
  return [...new Set([...catalog.suggested, ...catalog.story.map((r) => r.id)])]
}

/** Image ids → sendable URLs, labelled for the prompt. Missing or empty images drop out. */
export async function resolveReferences(dataDir: string, storyId: string, ids: string[]): Promise<ResolvedReference[]> {
  const { storyIds, images, owners } = await load(dataDir, storyId)
  const out: ResolvedReference[] = []
  for (const id of ids) {
    if (out.some((r) => r.id === id)) continue
    const image = images.get(id)
    const url = usableUrl(image)
    if (!image || !url) continue
    const owner = owners
      .filter((f) => parseVisualRefs(f.meta).some((r) => r.kind === 'image' && r.fragmentId === id))
      .sort((a, b) => Number(b.type === 'character') - Number(a.type === 'character'))[0]
    const label = storyIds.includes(id) ? STORY_LABEL : owner?.name ?? image.name
    out.push({ id, url, label })
  }
  return out
}

/** Tells the image model who's who, so "the woman" lines up with the right portrait. */
export function referenceNote(refs: ResolvedReference[]): string {
  if (refs.length === 0) return ''
  return `Reference images, in order: ${refs.map((r, i) => `${i + 1}. ${r.label}.`).join(' ')}`
}
