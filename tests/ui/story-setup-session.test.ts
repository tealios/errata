import { describe, expect, it } from 'vitest'
import {
  readStorySetupSession,
  writeStorySetupSession,
  type StorySetupSession,
} from '@/components/wizard/story-setup-session'

class MemoryStorage {
  private values = new Map<string, string>()

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }
}

const session: StorySetupSession = {
  messages: [
    { role: 'assistant', content: 'What are you starting with?' },
    { role: 'user', content: 'A courier carrying a stolen memory.' },
  ],
  checklist: [{ key: 'starting-point', status: 'covered', note: 'A rough premise' }],
  draftFragments: [{
    id: 'ch-mara',
    key: 'mara',
    type: 'character',
    name: 'Mara',
    description: 'Courier with a stolen memory',
    content: 'Mara is a cautious courier.',
  }],
}

describe('story setup session', () => {
  it('restores the setup conversation and working state for a story', () => {
    const storage = new MemoryStorage()

    writeStorySetupSession(storage, 'story-test', session)

    expect(readStorySetupSession(storage, 'story-test')).toEqual(session)
    expect(readStorySetupSession(storage, 'another-story')).toBeNull()
  })

  it('ignores malformed saved state', () => {
    const storage = new MemoryStorage()
    storage.setItem('errata:story-setup:story-test', '{"messages":"not-an-array"}')

    expect(readStorySetupSession(storage, 'story-test')).toBeNull()
  })

  it('keeps attached image ids and portrait links across reloads', () => {
    const storage = new MemoryStorage()
    writeStorySetupSession(storage, 'story-images', {
      messages: [{ role: 'user', content: 'Her face', images: ['att-0123456789abcdef'] }],
      checklist: [],
      draftFragments: [{ key: 'mara', type: 'character', name: 'Mara', description: 'Courier', content: 'Mara.', imageId: 'im-mara' }],
    })
    const read = readStorySetupSession(storage, 'story-images')
    expect(read?.messages[0].images).toEqual(['att-0123456789abcdef'])
    expect(read?.draftFragments[0].imageId).toBe('im-mara')
  })
})

