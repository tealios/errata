import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTempDir, makeTestSettings } from '../setup'
import { createFragment, createStory, getFragment } from '@/server/fragments/storage'
import { addProseSection, addProseVariation, getProseChain } from '@/server/fragments/prose-chain'
import { createApp } from '@/server/api'
import type { Fragment, StoryMeta } from '@/server/fragments/schema'

const storyId = 'archive-restore'

function story(): StoryMeta {
  const now = new Date().toISOString()
  return {
    id: storyId, name: 'S', description: '', coverImage: null, summary: '',
    createdAt: now, updatedAt: now, settings: makeTestSettings(),
  } as StoryMeta
}

function prose(id: string): Fragment {
  const now = new Date().toISOString()
  return {
    id, type: 'prose', name: id, description: '', content: `text of ${id}`,
    tags: [], refs: [], sticky: false, placement: 'user',
    createdAt: now, updatedAt: now, order: 0, meta: {}, archived: false,
  }
}

describe('restoring archived prose', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  let app: ReturnType<typeof createApp>

  const call = (method: string, path: string) =>
    app.fetch(new Request(`http://localhost/api${path}`, { method }))
  const activeIds = async () => (await getProseChain(dataDir, storyId))!.entries.map(e => e.active)

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
    await createStory(dataDir, story())
    for (const id of ['pr-aaaa', 'pr-bbbb', 'pr-bbb2', 'pr-cccc']) await createFragment(dataDir, storyId, prose(id))
    await addProseSection(dataDir, storyId, 'pr-aaaa')
    await addProseSection(dataDir, storyId, 'pr-bbbb')
    await addProseVariation(dataDir, storyId, 1, 'pr-bbb2')
    await addProseSection(dataDir, storyId, 'pr-cccc')
    app = createApp(dataDir)
  })

  afterEach(async () => { await cleanup() })

  it('puts a removed passage back where it was, then rejoins its variants', async () => {
    expect((await call('DELETE', `/stories/${storyId}/prose-chain/1`)).status).toBe(200)
    expect(await activeIds()).toEqual(['pr-aaaa', 'pr-cccc'])
    expect((await getFragment(dataDir, storyId, 'pr-bbbb'))!.meta.removedFrom).toBeTruthy()

    const first = await (await call('POST', `/stories/${storyId}/fragments/pr-bbbb/restore`)).json()
    expect(first.restoredTo).toBe('original')
    expect(first.meta.removedFrom).toBeUndefined()
    expect(await activeIds()).toEqual(['pr-aaaa', 'pr-bbbb', 'pr-cccc'])

    const second = await (await call('POST', `/stories/${storyId}/fragments/pr-bbb2/restore`)).json()
    expect(second.restoredTo).toBe('variant')
    const chain = (await getProseChain(dataDir, storyId))!
    expect(chain.entries[1].proseFragments).toEqual(['pr-bbbb', 'pr-bbb2'])
    // pr-bbb2 was the variant showing when the section was removed
    expect(chain.entries[1].active).toBe('pr-bbb2')
  })

  it('restores a removed first passage to the start', async () => {
    await call('DELETE', `/stories/${storyId}/prose-chain/0`)
    const res = await (await call('POST', `/stories/${storyId}/fragments/pr-aaaa/restore`)).json()
    expect(res.restoredTo).toBe('original')
    expect((await activeIds())[0]).toBe('pr-aaaa')
  })

  it('appends to the end when the passage it followed is gone too', async () => {
    await call('DELETE', `/stories/${storyId}/prose-chain/1`) // b
    await call('DELETE', `/stories/${storyId}/prose-chain/0`) // a
    const res = await (await call('POST', `/stories/${storyId}/fragments/pr-bbbb/restore`)).json()
    expect(res.restoredTo).toBe('end')
    expect(await activeIds()).toEqual(['pr-cccc', 'pr-bbbb'])
  })

  it('leaves a passage alone when it is still in the chain', async () => {
    await call('POST', `/stories/${storyId}/fragments/pr-aaaa/archive`)
    const res = await (await call('POST', `/stories/${storyId}/fragments/pr-aaaa/restore`)).json()
    expect(res.restoredTo).toBe('in-chain')
    expect(await activeIds()).toEqual(['pr-aaaa', 'pr-bbb2', 'pr-cccc'])
  })
})
