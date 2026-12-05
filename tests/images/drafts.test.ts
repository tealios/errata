import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createTempDir } from '../setup'
import {
  saveDraftBatch,
  listDraftBatches,
  readDraftImage,
  markDraftKept,
  deleteDraftBatch,
  type DraftBatchInput,
} from '@/server/images/drafts'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const JPG = 'data:image/jpeg;base64,/9j/4AAQ'

function input(over: Partial<DraftBatchInput> = {}): DraftBatchInput {
  return {
    subjectId: 'ch-mara',
    kind: 'portrait',
    mode: 'guided',
    prompt: 'A tall woman.',
    sentPrompt: 'A tall woman.\n\nInk wash.',
    styled: true,
    applyStyle: true,
    modelId: 'img/model',
    aspectRatio: '4:5',
    count: 2,
    referenceIds: ['im-a'],
    ...over,
  }
}

describe('image drafts', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  const storyId = 'story-drafts'

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
  })
  afterEach(async () => { await cleanup() })

  it('saves a batch with its images as files and lists newest first', async () => {
    const first = await saveDraftBatch(dataDir, storyId, input(), [
      { dataUrl: PNG, mediaType: 'image/png' },
      { dataUrl: JPG, mediaType: 'image/jpeg' },
    ])
    expect(first.images).toHaveLength(2)
    expect(first.images[0]).toMatchObject({ mediaType: 'image/png' })
    expect(first.images[0]).not.toHaveProperty('dataUrl')

    await new Promise((r) => setTimeout(r, 5))
    const second = await saveDraftBatch(dataDir, storyId, input({ subjectId: null, kind: 'location' }), [
      { dataUrl: PNG, mediaType: 'image/png' },
    ])

    const all = await listDraftBatches(dataDir, storyId)
    expect(all.map((b) => b.id)).toEqual([second.id, first.id])
    expect(all[1]).toMatchObject({ subjectId: 'ch-mara', kind: 'portrait', referenceIds: ['im-a'], sentPrompt: 'A tall woman.\n\nInk wash.' })
  })

  it('reads an image back as bytes and as a data url', async () => {
    const batch = await saveDraftBatch(dataDir, storyId, input(), [{ dataUrl: JPG, mediaType: 'image/jpeg' }])
    const img = await readDraftImage(dataDir, storyId, batch.id, batch.images[0].key)
    expect(img?.mediaType).toBe('image/jpeg')
    expect(img?.dataUrl).toBe(JPG)
    expect(await readDraftImage(dataDir, storyId, batch.id, 'nope')).toBeNull()
    expect(await readDraftImage(dataDir, storyId, '../escape', batch.images[0].key)).toBeNull()
  })

  it('marks an image kept and deletes a batch with its files', async () => {
    const batch = await saveDraftBatch(dataDir, storyId, input(), [{ dataUrl: PNG, mediaType: 'image/png' }])
    const kept = await markDraftKept(dataDir, storyId, batch.id, batch.images[0].key, { fragmentId: 'im-new', attachedTo: 'ch-mara' })
    expect(kept?.images[0]).toMatchObject({ keptAs: 'im-new', attachedTo: 'ch-mara' })
    expect((await listDraftBatches(dataDir, storyId))[0].images[0].keptAs).toBe('im-new')

    expect(await deleteDraftBatch(dataDir, storyId, batch.id)).toBe(true)
    expect(await listDraftBatches(dataDir, storyId)).toEqual([])
    expect(await readDraftImage(dataDir, storyId, batch.id, batch.images[0].key)).toBeNull()
    expect(await deleteDraftBatch(dataDir, storyId, batch.id)).toBe(false)
  })

  it('lists nothing for a story with no drafts', async () => {
    expect(await listDraftBatches(dataDir, 'story-empty')).toEqual([])
  })
})
