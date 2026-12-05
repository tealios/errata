import { describe, it, expect } from 'vitest'
import { charactersInPassage, buildIllustrationRequest, withHouseStyle, ILLUSTRATION_SYSTEM } from '@/server/images/prompt'
import type { Fragment } from '@/server/fragments/schema'

function frag(id: string, name: string, content = '', extra: Partial<Fragment> = {}): Fragment {
  const now = new Date().toISOString()
  return {
    id, type: id.startsWith('ch') ? 'character' : 'prose', name, description: '', content,
    tags: [], refs: [], sticky: false, placement: 'user', createdAt: now, updatedAt: now,
    order: 0, meta: {}, archived: false, version: 1, versions: [], ...extra,
  }
}

describe('illustration prompt', () => {
  const mara = frag('ch-mara', 'Mara Voss', 'Tall, silver-streaked braid, burn scar on left hand.')
  const ilo = frag('ch-ilo', 'Ilo', 'A small boy with a red scarf.')
  const ghost = frag('ch-ghost', 'Ghost', 'Never appears.', { archived: true })

  it('finds characters by full or first name, most mentioned first', () => {
    const passage = 'Mara lit the lamp. Ilo watched. "Mara," he said. Mara Voss turned. Ghost.'
    expect(charactersInPassage(passage, [ilo, mara, ghost]).map((c) => c.id)).toEqual(['ch-mara', 'ch-ilo'])
  })

  it('builds a request with character looks, passage, direction, and style', () => {
    const req = buildIllustrationRequest({
      passage: frag('pr-aaaa', 'p', 'Mara lit the lamp in the archive.'),
      previous: 'Rain all night.',
      characters: [mara],
      storyName: 'The Archive',
      storyDescription: 'A librarian guards forbidden books.',
      houseStyle: 'Ink and watercolour, muted ochre.',
    }, 'Focus on her hands')
    expect(req).toContain('Mara Voss: Tall, silver-streaked braid')
    expect(req).toContain('Just before this passage:\nRain all night.')
    expect(req).toContain("Author's direction:\nFocus on her hands")
    expect(req).toContain('House style:\nInk and watercolour')
  })

  it('appends the house style once', () => {
    expect(withHouseStyle('A lamp.', 'Ink wash.')).toBe('A lamp.\n\nInk wash.')
    expect(withHouseStyle('A lamp. Ink wash.', 'Ink wash.')).toBe('A lamp. Ink wash.')
    expect(withHouseStyle(' A lamp. ', undefined)).toBe('A lamp.')
  })

  it('prepends the house style when placed at the start', () => {
    expect(withHouseStyle('A lamp.', 'Ink wash.', 'start')).toBe('Ink wash.\n\nA lamp.')
    expect(withHouseStyle('A lamp.', 'Ink wash.', 'end')).toBe('A lamp.\n\nInk wash.')
  })

  it('tells the librarian not to restate the house style', () => {
    expect(ILLUSTRATION_SYSTEM).not.toMatch(/end the prompt with it/i)
    expect(ILLUSTRATION_SYSTEM).toMatch(/added separately/i)
  })
})
