import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createTempDir, makeTestSettings } from '../setup'
import { createStory, createFragment } from '@/server/fragments/storage'
import type { Fragment } from '@/server/fragments/schema'
import { loadReferenceCatalog, defaultReferenceIds, resolveReferences, referenceNote } from '@/server/images/references'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function frag(id: string, type: string, name: string, content = '', meta: Record<string, unknown> = {}): Fragment {
  const now = new Date().toISOString()
  return {
    id, type, name, description: '', content, tags: [], refs: [], sticky: false, placement: 'user',
    createdAt: now, updatedAt: now, order: 0, meta, archived: false, version: 1, versions: [],
  }
}

const img = (id: string) => ({ fragmentId: id, kind: 'image' })

describe('illustration references', () => {
  let dataDir: string
  let cleanup: () => Promise<void>
  const storyId = 'story-refs'

  beforeEach(async () => {
    const tmp = await createTempDir()
    dataDir = tmp.path
    cleanup = tmp.cleanup
    await createStory(dataDir, {
      id: storyId, name: 'Refs', description: '', coverImage: null, summary: '',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      settings: makeTestSettings({ imageReferences: ['im-style', 'im-gone'] }),
    })
    await createFragment(dataDir, storyId, frag('im-style', 'image', 'Ink plate', PNG))
    await createFragment(dataDir, storyId, frag('im-mara', 'image', 'Mara portrait', PNG))
    await createFragment(dataDir, storyId, frag('im-ilo', 'image', 'Ilo sketch', JSON.stringify({ url: 'https://x.test/ilo.png' })))
    await createFragment(dataDir, storyId, frag('im-blank', 'image', 'Empty', ''))
    await createFragment(dataDir, storyId, frag('ch-mara', 'character', 'Mara Voss', 'Tall.', { visualRefs: [img('im-mara')] }))
    await createFragment(dataDir, storyId, frag('ch-ilo', 'character', 'Ilo', 'Small.', { visualRefs: [img('im-ilo'), img('im-blank')] }))
    await createFragment(dataDir, storyId, frag('ch-bare', 'character', 'Bare', 'No pictures.'))
    await createFragment(dataDir, storyId, frag('kn-hall', 'knowledge', 'The Hall', 'Stone.', { visualRefs: [img('im-style')] }))
    await createFragment(dataDir, storyId, frag('pr-lamp', 'prose', 'p', 'Mara lit the lamp in the hall.'))
  })
  afterEach(async () => { await cleanup() })

  it('catalogs fragments with usable images, characters first, and suggests passage characters', async () => {
    const cat = await loadReferenceCatalog(dataDir, storyId, 'pr-lamp')
    expect(cat.story.map((r) => r.id)).toEqual(['im-style'])
    expect(cat.sources.map((s) => s.fragmentId)).toEqual(['ch-ilo', 'ch-mara', 'kn-hall'])
    expect(cat.sources.find((s) => s.fragmentId === 'ch-ilo')!.images.map((i) => i.id)).toEqual(['im-ilo'])
    expect(cat.sources.find((s) => s.fragmentId === 'ch-ilo')!.images[0].url).toBe('https://x.test/ilo.png')
    expect(cat.suggested).toEqual(['im-mara'])
  })

  it("suggests a non-prose subject's own image first, then characters named in it", async () => {
    expect((await loadReferenceCatalog(dataDir, storyId, 'ch-mara')).suggested).toEqual(['im-mara'])
    await createFragment(dataDir, storyId, frag('kn-yard', 'knowledge', 'The Yard', 'Where Ilo plays.', { visualRefs: [img('im-mara')] }))
    expect((await loadReferenceCatalog(dataDir, storyId, 'kn-yard')).suggested).toEqual(['im-mara', 'im-ilo'])
  })

  it('defaults to passage characters, then story references', async () => {
    expect(await defaultReferenceIds(dataDir, storyId, 'pr-lamp')).toEqual(['im-mara', 'im-style'])
  })

  it('resolves ids to urls with labels, skipping missing and empty images', async () => {
    const refs = await resolveReferences(dataDir, storyId, ['im-mara', 'im-gone', 'im-blank', 'im-style', 'im-mara'])
    expect(refs).toEqual([
      { id: 'im-mara', url: PNG, label: 'Mara Voss' },
      { id: 'im-style', url: PNG, label: 'style reference' },
    ])
  })

  it('writes a numbered note for the image model', () => {
    expect(referenceNote([])).toBe('')
    expect(referenceNote([{ id: 'a', url: PNG, label: 'Mara Voss' }, { id: 'b', url: PNG, label: 'style reference' }]))
      .toBe('Reference images, in order: 1. Mara Voss. 2. style reference.')
  })
})
