import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTempDir, makeTestSettings } from '../setup'
import { createStory, getFragment, getStory, listFragments } from '@/server/fragments/storage'
import { saveAttachment } from '@/server/attachments/storage'
import { syncStorySetupSnapshot, listPersistedStorySetupFragments } from '@/server/story-setup/sync'
import { keepStorySetupImage } from '@/server/story-setup/images'
import type { StoryMeta } from '@/server/fragments/schema'

const STORY = 'story-setup-images'
// 1x1 transparent PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function makeStory(): StoryMeta {
  const now = new Date().toISOString()
  return {
    id: STORY,
    name: 'New Story',
    description: '',
    coverImage: null,
    summary: '',
    createdAt: now,
    updatedAt: now,
    settings: makeTestSettings(),
  }
}

describe('keeping story setup images', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  let attachmentId: string

  beforeEach(async () => {
    const temp = await createTempDir()
    dataDir = temp.path
    cleanup = temp.cleanup
    await createStory(dataDir, makeStory())
    attachmentId = (await saveAttachment(dataDir, STORY, PNG)).id
    await syncStorySetupSnapshot(dataDir, STORY, {
      story: null,
      fragments: [{ key: 'mara', type: 'character', name: 'Mara', description: 'Courier', content: 'Mara carries memories.' }],
    })
  })

  afterEach(async () => cleanup())

  it('makes an attached image a setup character\'s portrait', async () => {
    const kept = await keepStorySetupImage(dataDir, STORY, {
      attachmentId, use: 'portrait', fragmentKey: 'Mara', name: 'Mara — portrait', description: 'Mara in rain',
    })
    expect(kept.attachedTo?.key).toBe('mara')
    const image = await getFragment(dataDir, STORY, kept.imageId)
    expect(image?.type).toBe('image')
    expect(image?.content).toBe(PNG)

    const [mara] = await listPersistedStorySetupFragments(dataDir, STORY)
    expect(mara.imageId).toBe(kept.imageId)
  })

  it('sets the story cover and reuses the image when the same attachment is kept again', async () => {
    const first = await keepStorySetupImage(dataDir, STORY, { attachmentId, use: 'cover', name: 'Cover', description: '' })
    const second = await keepStorySetupImage(dataDir, STORY, { attachmentId, use: 'reference', name: 'Cover', description: '' })
    expect(second.imageId).toBe(first.imageId)
    expect(second.reused).toBe(true)
    const story = await getStory(dataDir, STORY)
    expect(story?.coverImage).toBe(PNG)
    expect(story?.settings.imageReferences).toEqual([first.imageId])
    expect((await listFragments(dataDir, STORY, 'image'))).toHaveLength(1)
  })

  it('refuses unknown attachments and portraits without a real fragment', async () => {
    await expect(keepStorySetupImage(dataDir, STORY, {
      attachmentId: 'att-0000000000000000', use: 'cover', name: 'x', description: '',
    })).rejects.toThrow(/No attached image/)
    await expect(keepStorySetupImage(dataDir, STORY, {
      attachmentId, use: 'portrait', fragmentKey: 'nobody', name: 'x', description: '',
    })).rejects.toThrow(/No fragment/)
  })
})

describe('story setup sync versioning', () => {
  let dataDir: string
  let cleanup: () => Promise<void>

  beforeEach(async () => {
    const temp = await createTempDir()
    dataDir = temp.path
    cleanup = temp.cleanup
    await createStory(dataDir, makeStory())
  })

  afterEach(async () => cleanup())

  it('does not add a version when a resent fragment is unchanged', async () => {
    const draft = { key: 'mara', type: 'character' as const, name: 'Mara', description: 'Courier', content: 'Mara carries memories.' }
    await syncStorySetupSnapshot(dataDir, STORY, { story: null, fragments: [draft] })
    await syncStorySetupSnapshot(dataDir, STORY, { story: null, fragments: [draft] })
    await syncStorySetupSnapshot(dataDir, STORY, { story: null, fragments: [{ ...draft, content: undefined }] })
    const [mara] = await listFragments(dataDir, STORY, 'character')
    expect(mara.version).toBe(1)
  })

  it('leaves the story untouched when the snapshot is rejected', async () => {
    await expect(syncStorySetupSnapshot(dataDir, STORY, {
      story: { name: 'Renamed', description: 'x' },
      fragments: [{ key: 'ghost', type: 'character', name: 'Ghost', description: 'No content' }],
    })).rejects.toThrow(/content/)
    expect((await getStory(dataDir, STORY))?.name).toBe('New Story')
  })
})
