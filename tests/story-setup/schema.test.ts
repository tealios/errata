import { describe, expect, it } from 'vitest'
import { StorySetupSnapshotSchema, normalizeStorySetupSnapshot } from '@/server/story-setup/schema'

const checklist = [
  'starting-point', 'premise', 'characters', 'goal', 'setting', 'voice', 'opening',
].map(key => ({ key, status: 'partial' as const, note: '' }))

function character(i: number, overrides: Record<string, unknown> = {}) {
  return {
    key: `side-${i}`,
    type: 'character',
    name: `Side character ${i}`,
    description: `Minor figure ${i}`,
    content: `Side character ${i} lingers at the edge of scenes.`,
    ...overrides,
  }
}

describe('StorySetupSnapshotSchema', () => {
  it('accepts a cast larger than a dozen fragments', () => {
    const fragments = Array.from({ length: 15 }, (_, i) => character(i))
    const parsed = StorySetupSnapshotSchema.safeParse({ story: null, checklist, fragments })
    expect(parsed.success).toBe(true)
  })

  it('accepts an over-long description and trims it to the 250 character limit instead of failing the save', () => {
    const parsed = StorySetupSnapshotSchema.safeParse({
      story: null,
      checklist,
      fragments: [character(0, { description: 'x'.repeat(400) })],
    })
    expect(parsed.success).toBe(true)
    const normalized = normalizeStorySetupSnapshot(parsed.data!)
    expect(normalized.fragments[0].description.length).toBeLessThanOrEqual(250)
  })

  it('lets content be omitted so unchanged fragments need not be resent', () => {
    const parsed = StorySetupSnapshotSchema.safeParse({
      story: null,
      checklist,
      fragments: [character(0, { content: undefined })],
    })
    expect(parsed.success).toBe(true)
  })

  it('fills, orders and trims the checklist so a partial or long one still saves', () => {
    const parsed = StorySetupSnapshotSchema.parse({
      story: null,
      checklist: [
        { key: 'voice', status: 'covered', note: 'n'.repeat(300) },
        { key: 'starting-point', status: 'partial', note: 'A mood' },
      ],
      fragments: [],
    })
    const { checklist: out } = normalizeStorySetupSnapshot(parsed)
    expect(out.map(item => item.key)).toEqual([
      'starting-point', 'premise', 'characters', 'goal', 'setting', 'voice', 'opening',
    ])
    expect(out[0]).toEqual({ key: 'starting-point', status: 'partial', note: 'A mood' })
    expect(out[1].status).toBe('missing')
    expect(out[5].note.length).toBeLessThanOrEqual(160)
  })

  it('slugs messy keys and merges duplicates, last one winning', () => {
    const parsed = StorySetupSnapshotSchema.parse({
      story: { name: '  The Memory Courier  ', description: 'A courier.' },
      checklist,
      fragments: [
        character(0, { key: 'Mara Voss', content: 'first' }),
        character(1, { key: 'mara-voss', content: 'second' }),
      ],
    })
    const normalized = normalizeStorySetupSnapshot(parsed)
    expect(normalized.fragments).toHaveLength(1)
    expect(normalized.fragments[0]).toMatchObject({ key: 'mara-voss', content: 'second' })
    expect(normalized.story?.name).toBe('The Memory Courier')
  })
})
