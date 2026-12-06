/**
 * Keeping images the writer attaches during story setup.
 *
 * A chat attachment is only a file the model can look at. When the model
 * decides an image belongs in the story, it is copied into an ordinary
 * `image` fragment and, depending on its use, becomes the story cover, a
 * setup fragment's portrait, or one of the story's illustration references.
 * Keeping the same attachment twice reuses the first image fragment.
 */

import { generateFragmentId } from '@/lib/fragment-ids'
import { withKeyLock } from '../async-lock'
import { readAttachment } from '../attachments/storage'
import { createFragment, getFragment, getStory, listFragments, updateFragment, updateStory } from '../fragments/storage'
import type { Fragment } from '../fragments/schema'
import { prependImageRef } from '../images/attach'
import {
  STORY_SETUP_DESCRIPTION_MAX,
  STORY_SETUP_NAME_MAX,
  normalizeStorySetupKey,
  type StorySetupImageUse,
} from './schema'

/** Matches the story reference cap in routes/images.ts and the settings schema. */
const MAX_STORY_REFERENCES = 8

export interface KeepStorySetupImageInput {
  attachmentId: string
  use: StorySetupImageUse
  fragmentKey?: string | null
  name: string
  description: string
}

export interface KeptStorySetupImage {
  imageId: string
  name: string
  use: StorySetupImageUse
  /** The fragment the image now illustrates, for a portrait. */
  attachedTo?: { id: string; key?: string; name: string }
  /** True when this attachment had already been kept. */
  reused: boolean
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

function findTarget(fragments: Fragment[], keyOrId: string): Fragment | undefined {
  const key = normalizeStorySetupKey(keyOrId)
  return fragments.find(f => f.meta?.storySetupKey === key)
    ?? fragments.find(f => f.id === keyOrId.trim())
}

export async function keepStorySetupImage(
  dataDir: string,
  storyId: string,
  input: KeepStorySetupImageInput,
): Promise<KeptStorySetupImage> {
  const attachmentId = input.attachmentId.trim()
  const attachment = await readAttachment(dataDir, storyId, attachmentId)
  if (!attachment) {
    throw new Error(`No attached image "${attachmentId}". Use an id listed under "Attached images" in the writer's messages.`)
  }

  const fragments = await listFragments(dataDir, storyId)
  let target: Fragment | undefined
  if (input.use === 'portrait') {
    if (!input.fragmentKey?.trim()) throw new Error('A portrait needs fragmentKey: the setup fragment the image shows.')
    target = findTarget(fragments, input.fragmentKey)
    if (!target) throw new Error(`No fragment with key or id "${input.fragmentKey}". Save it with updateStorySetup first.`)
  }

  return withKeyLock(`story-setup-image:${storyId}:${attachmentId}`, async () => {
    const now = new Date().toISOString()
    const latest = await listFragments(dataDir, storyId)
    let image = latest.find(f => f.type === 'image' && f.meta?.storySetupAttachment === attachmentId)
    const reused = Boolean(image)

    if (!image) {
      const dataUrl = `data:${attachment.mediaType};base64,${Buffer.from(attachment.bytes).toString('base64')}`
      image = {
        id: generateFragmentId('image'),
        type: 'image',
        name: clip(input.name, STORY_SETUP_NAME_MAX) || 'Story image',
        description: clip(input.description, STORY_SETUP_DESCRIPTION_MAX) || 'Image from story setup.',
        content: dataUrl,
        tags: ['story-setup', input.use === 'reference' ? 'reference' : input.use],
        refs: [],
        sticky: false,
        placement: 'user',
        createdAt: now,
        updatedAt: now,
        order: 0,
        meta: { storySetupAttachment: attachmentId, storySetupUse: input.use },
        archived: false,
        version: 1,
        versions: [],
      }
      await createFragment(dataDir, storyId, image)
    }
    const imageId = image.id
    const imageContent = image.content

    if (input.use === 'cover' || input.use === 'reference') {
      await withKeyLock(`story-settings:${storyId}`, async () => {
        const story = await getStory(dataDir, storyId)
        if (!story) throw new Error(`Story ${storyId} not found`)
        if (input.use === 'cover') {
          await updateStory(dataDir, { ...story, coverImage: imageContent, updatedAt: now })
          return
        }
        const refs = story.settings.imageReferences ?? []
        if (refs.includes(imageId)) return
        if (refs.length >= MAX_STORY_REFERENCES) {
          throw new Error(`The story already holds ${MAX_STORY_REFERENCES} reference images; the image was saved but not added as a reference.`)
        }
        await updateStory(dataDir, {
          ...story,
          settings: { ...story.settings, imageReferences: [...refs, imageId] },
          updatedAt: now,
        })
      })
      return { imageId, name: image.name, use: input.use, reused }
    }

    const targetId = target!.id
    const attachedTo = await withKeyLock(`fragment:${storyId}:${targetId}`, async () => {
      const fresh = await getFragment(dataDir, storyId, targetId)
      if (!fresh) throw new Error(`Fragment ${targetId} disappeared`)
      await updateFragment(dataDir, storyId, {
        ...fresh,
        meta: prependImageRef(fresh.meta ?? {}, imageId),
        updatedAt: now,
      })
      return {
        id: fresh.id,
        ...(typeof fresh.meta?.storySetupKey === 'string' ? { key: fresh.meta.storySetupKey } : {}),
        name: fresh.name,
      }
    })
    return { imageId, name: image.name, use: input.use, attachedTo, reused }
  })
}
